// Paints swatches onto the customer's real nails, keeping the photo's own
// light and shadow so the result looks like polish rather than a sticker.

import { traceNailShape } from "@/features/vision/nailShapes";
import { extensionRatio } from "@/features/vision/nailGeometry";
import type { NailLength, NailShape } from "@/types/nails";
import { add, clamp, dot, hash2, len, luminance, perp, scale, sub, trimmedMean, type Vec } from "./geometry";
import type { NailRegion } from "./segment";
import { boxBlur, SWATCH_H, SWATCH_W, type Swatch } from "./swatch";

export type PaintLength = "natural" | NailLength;

export interface PaintOptions {
  length: PaintLength;
  shape: NailShape;
}

interface Box {
  x0: number;
  y0: number;
  w: number;
  h: number;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Final nail mask (natural outline, or the chosen shape extended past the tip). */
function nailMask(region: NailRegion, opts: PaintOptions, imgW: number, imgH: number): { box: Box; alpha: Float32Array; total: number } {
  const L = len(sub(region.tip, region.cuticle));
  if (opts.length === "natural") {
    const { x0, y0, w, h, data } = region.mask;
    const raw = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) raw[i] = data[i] ? 1 : 0;
    return { box: { x0, y0, w, h }, alpha: boxBlur(raw, w, h, 1), total: L };
  }
  const total = L * (1 + extensionRatio(opts.length, opts.shape));
  const width = region.width * 1.02;
  const corners = [
    add(region.cuticle, scale(perp(region.u), width)),
    sub(region.cuticle, scale(perp(region.u), width)),
    add(add(region.cuticle, scale(region.u, total)), scale(perp(region.u), width)),
    sub(add(region.cuticle, scale(region.u, total)), scale(perp(region.u), width)),
  ];
  const x0 = clamp(Math.floor(Math.min(...corners.map((c) => c.x))) - 2, 0, imgW - 1);
  const y0 = clamp(Math.floor(Math.min(...corners.map((c) => c.y))) - 2, 0, imgH - 1);
  const x1 = clamp(Math.ceil(Math.max(...corners.map((c) => c.x))) + 2, 1, imgW);
  const y1 = clamp(Math.ceil(Math.max(...corners.map((c) => c.y))) + 2, 1, imgH);
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const alpha = new Float32Array(w * h);
  if (!ctx) return { box: { x0, y0, w, h }, alpha, total };
  ctx.translate(region.cuticle.x - x0, region.cuticle.y - y0);
  ctx.rotate(Math.atan2(region.u.y, region.u.x) - Math.PI / 2);
  ctx.beginPath();
  traceNailShape(ctx, opts.shape, width, total, -width / 2, -L * 0.04);
  ctx.closePath();
  ctx.fillStyle = "#fff";
  ctx.fill();
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 0; i < w * h; i++) alpha[i] = data[i * 4 + 3] / 255;
  return { box: { x0, y0, w, h }, alpha, total };
}

const sampleTexture = (tex: ImageData, u: number, v: number, out: number[]) => {
  const x = clamp(u * SWATCH_W - 0.5, 0, SWATCH_W - 1);
  const y = clamp(v * SWATCH_H - 0.5, 0, SWATCH_H - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(SWATCH_W - 1, x0 + 1);
  const y1 = Math.min(SWATCH_H - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const d = tex.data;
  for (let c = 0; c < 4; c++) {
    const a = d[(y0 * SWATCH_W + x0) * 4 + c] * (1 - fx) + d[(y0 * SWATCH_W + x1) * 4 + c] * fx;
    const b = d[(y1 * SWATCH_W + x0) * 4 + c] * (1 - fx) + d[(y1 * SWATCH_W + x1) * 4 + c] * fx;
    out[c] = a * (1 - fy) + b * fy;
  }
};

/** Paint one nail into `out` (RGBA, same size as `src`). */
export function paintNail(src: ImageData, out: ImageData, region: NailRegion, swatch: Swatch, opts: PaintOptions) {
  const W = src.width;
  const H = src.height;
  const { box, alpha, total } = nailMask(region, opts, W, H);
  const n = perp(region.u);
  const nat = region.mask;
  const inNatural = (x: number, y: number) => {
    const mx = x - nat.x0;
    const my = y - nat.y0;
    return mx >= 0 && my >= 0 && mx < nat.w && my < nat.h && nat.data[my * nat.w + mx] > 0;
  };

  // Observed lighting on the real nail. Blurs only look at nail pixels
  // (normalised convolution) so the darker skin around it doesn't leak in.
  const lum = new Float32Array(box.w * box.h);
  const natW = new Float32Array(box.w * box.h);
  const natLums: number[] = [];
  for (let y = 0; y < box.h; y++)
    for (let x = 0; x < box.w; x++) {
      const i = ((y + box.y0) * W + (x + box.x0)) * 4;
      const k = y * box.w + x;
      if (!inNatural(x + box.x0, y + box.y0)) continue;
      const l = luminance(src.data[i], src.data[i + 1], src.data[i + 2]);
      lum[k] = l;
      natW[k] = 1;
      natLums.push(l);
    }
  const meanL = Math.max(1, trimmedMean(natLums, 0.2, 0.8));
  const nblur = (r: number) => {
    const num = boxBlur(lum, box.w, box.h, r);
    const den = boxBlur(natW, box.w, box.h, r);
    for (let k = 0; k < num.length; k++) num[k] = den[k] > 1e-3 ? num[k] / den[k] : meanL;
    return num;
  };
  const soft = nblur(Math.max(1, Math.round(region.width / 16)));
  const broad = nblur(Math.max(2, Math.round(region.width / 3)));

  const px = [0, 0, 0, 0];
  const glitterScale = Math.max(1, region.width / 40);
  for (let y = 0; y < box.h; y++)
    for (let x = 0; x < box.w; x++) {
      const k = y * box.w + x;
      const a = alpha[k];
      if (a <= 0.01) continue;
      const gx = x + box.x0;
      const gy = y + box.y0;
      const d = sub({ x: gx, y: gy } as Vec, region.cuticle);
      const s = dot(d, region.u) / total; // 0 cuticle → 1 free edge
      const t = dot(d, n) / region.width; // -0.5 … 0.5 across

      // Base paint.
      let r: number;
      let g: number;
      let b: number;
      if (swatch.kind === "art") {
        sampleTexture(swatch.texture, t + 0.5, 1 - clamp(s, 0, 1), px);
        const ta = px[3] / 255;
        r = px[0] * ta + swatch.color[0] * (1 - ta);
        g = px[1] * ta + swatch.color[1] * (1 - ta);
        b = px[2] * ta + swatch.color[2] * (1 - ta);
      } else {
        [r, g, b] = swatch.color;
        if (swatch.sparkle > 0.05) {
          const cx = Math.floor(gx / glitterScale);
          const cy = Math.floor(gy / glitterScale);
          const h1 = hash2(cx, cy);
          const grain = (hash2(cx + 17, cy - 5) - 0.5) * 28 * swatch.sparkle;
          r += grain;
          g += grain * 0.8;
          b += grain * 0.8;
          if (h1 > 1 - 0.06 * swatch.sparkle) {
            const flash = 0.5 + 0.5 * hash2(cx - 3, cy + 9);
            r += (255 - r) * flash * 0.8;
            g += (240 - g) * flash * 0.7;
            b += (240 - b) * flash * 0.7;
          }
        }
      }

      // Shading: a curved-nail base, plus the photo's own light on the real nail.
      const cyl = 1 - 0.28 * (2 * t) ** 2;
      // Same base curve everywhere so the real nail and the extension match;
      // on the real nail, the photo's light direction adds gentle variation.
      let shade = 0.95 * cyl;
      let spec = 0;
      if (inNatural(gx, gy)) {
        const obs = broad[k] / meanL;
        shade *= clamp(1 + 0.25 * (obs - 1), 0.88, 1.1);
        // Real reflections on the nail come through as gloss.
        spec += Math.max(0, soft[k] - broad[k] - 10) * 0.8;
      }
      // Gel-style highlight streak along one side.
      const streak = Math.exp(-(((t + 0.2) / 0.075) ** 2)) * smoothstep(0.12, 0.35, s) * (1 - smoothstep(0.75, 0.97, s));
      spec += streak * 85;
      // Slightly darker rim so the edge reads.
      const rim = 1 - 0.18 * smoothstep(0.38, 0.5, Math.abs(t));

      const oi = (gy * W + gx) * 4;
      const pr = clamp(r * shade * rim + spec, 0, 255);
      const pg = clamp(g * shade * rim + spec, 0, 255);
      const pb = clamp(b * shade * rim + spec, 0, 255);
      out.data[oi] = out.data[oi] * (1 - a) + pr * a;
      out.data[oi + 1] = out.data[oi + 1] * (1 - a) + pg * a;
      out.data[oi + 2] = out.data[oi + 2] * (1 - a) + pb * a;
    }
}

/** Paint every assigned nail. Returns a new ImageData. */
export function paintHand(
  src: ImageData,
  nails: { region: NailRegion; swatch: Swatch | null }[],
  opts: PaintOptions,
): ImageData {
  const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  for (const { region, swatch } of nails) if (swatch) paintNail(src, out, region, swatch, opts);
  return out;
}
