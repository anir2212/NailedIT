// Turns a nail cut out of an inspiration photo into a reusable "swatch":
// either a solid colour (+ glitter amount) or flattened artwork.

import { add, clamp, len, luminance, perp, rgbToLab, scale, sub, trimmedMean, type Vec } from "./geometry";
import type { NailRegion } from "./segment";

/** Canonical nail texture size: tip at the top, cuticle at the bottom. */
export const SWATCH_W = 96;
export const SWATCH_H = 160;

export interface Swatch {
  id: string;
  kind: "solid" | "art";
  /** Base colour (sRGB). */
  color: [number, number, number];
  /** 0 = plain, 1 = heavy glitter. */
  sparkle: number;
  /** Artwork in canonical space (alpha = inside the nail). */
  texture: ImageData;
}

const sampleBilinear = (img: ImageData, x: number, y: number, out: number[]) => {
  const { width: w, height: h, data } = img;
  const x0 = clamp(Math.floor(x), 0, w - 1);
  const y0 = clamp(Math.floor(y), 0, h - 1);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = clamp(x - x0, 0, 1);
  const fy = clamp(y - y0, 0, 1);
  for (let c = 0; c < 4; c++) {
    const a = data[(y0 * w + x0) * 4 + c] * (1 - fx) + data[(y0 * w + x1) * 4 + c] * fx;
    const b = data[(y1 * w + x0) * 4 + c] * (1 - fx) + data[(y1 * w + x1) * 4 + c] * fx;
    out[c] = a * (1 - fy) + b * fy;
  }
};

const insideMask = (region: NailRegion, p: Vec) => {
  const { x0, y0, w, h, data } = region.mask;
  const x = Math.round(p.x) - x0;
  const y = Math.round(p.y) - y0;
  return x >= 0 && y >= 0 && x < w && y < h && data[y * w + x] > 0;
};

/** Image point for canonical coords: t in [-0.5, 0.5] across, s in [0, 1] cuticle → tip. */
export const canonicalToImage = (region: NailRegion, t: number, s: number): Vec => {
  const L = len(sub(region.tip, region.cuticle));
  return add(add(region.cuticle, scale(region.u, s * L)), scale(perp(region.u), t * region.width));
};

/** Box blur of a single-channel float image (in place via separable passes). */
export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * r + 1);
      acc += src[y * w + clamp(x + r + 1, 0, w - 1)] - src[y * w + clamp(x - r, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x];
    }
  }
  return out;
}

export function extractSwatch(img: ImageData, region: NailRegion, id: string): Swatch {
  const W = SWATCH_W;
  const H = SWATCH_H;
  const tex = new ImageData(W, H);
  const px = [0, 0, 0, 0];
  const lum = new Float32Array(W * H);
  const inside = new Uint8Array(W * H);

  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const t = (i + 0.5) / W - 0.5;
      const s = 1 - (j + 0.5) / H;
      const p = canonicalToImage(region, t, s);
      sampleBilinear(img, p.x, p.y, px);
      const k = j * W + i;
      tex.data.set([px[0], px[1], px[2], 255], k * 4);
      lum[k] = luminance(px[0], px[1], px[2]);
      inside[k] = insideMask(region, p) ? 1 : 0;
    }

  // Median colour of the nail, then drop glare (much brighter and less colourful).
  const labs: [number, number, number][] = [];
  const insideLums: number[] = [];
  for (let k = 0; k < W * H; k++) {
    if (!inside[k]) continue;
    labs.push(rgbToLab(tex.data[k * 4], tex.data[k * 4 + 1], tex.data[k * 4 + 2]));
    insideLums.push(lum[k]);
  }
  const med = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
  const mL = med(labs.map((l) => l[0]));
  const mA = med(labs.map((l) => l[1]));
  const mB = med(labs.map((l) => l[2]));
  const mChroma = Math.hypot(mA, mB);
  const isGlare = new Uint8Array(W * H);
  const glareLum = med(insideLums) + 45;
  for (let k = 0; k < W * H; k++) {
    if (!inside[k]) continue;
    const [L, A, B] = rgbToLab(tex.data[k * 4], tex.data[k * 4 + 1], tex.data[k * 4 + 2]);
    if ((L > mL + 22 && Math.hypot(A, B) < mChroma * 0.7) || lum[k] > glareLum) isGlare[k] = 1;
  }

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  let counted = 0;
  let different = 0;
  for (let k = 0; k < W * H; k++) {
    if (!inside[k] || isGlare[k]) continue;
    const r = tex.data[k * 4];
    const g = tex.data[k * 4 + 1];
    const b = tex.data[k * 4 + 2];
    rs.push(r);
    gs.push(g);
    bs.push(b);
    const [Lk, A, B] = rgbToLab(r, g, b);
    counted++;
    // Lightness counts half, so shading alone doesn't look like artwork.
    if (Math.hypot((Lk - mL) * 0.5, A - mA, B - mB) > 18) different++;
  }
  const color: [number, number, number] = [trimmedMean(rs, 0.25, 0.75), trimmedMean(gs, 0.25, 0.75), trimmedMean(bs, 0.25, 0.75)];
  // Artwork when a meaningful part of the nail is a clearly different colour.
  const kind: Swatch["kind"] = counted > 0 && different / counted > 0.06 ? "art" : "solid";

  // Glitter = fine luminance texture after removing smooth lighting.
  const smooth = boxBlur(lum, W, H, 3);
  const fine: number[] = [];
  for (let k = 0; k < W * H; k++) if (inside[k] && !isGlare[k]) fine.push(Math.abs(lum[k] - smooth[k]));
  const sparkle = clamp((trimmedMean(fine, 0.5, 0.98) - 3) / 10, 0, 1);

  // Flatten the inspiration photo's lighting so it isn't painted twice.
  const broad = boxBlur(lum, W, H, 18);
  const meanL = trimmedMean(insideLums);
  for (let k = 0; k < W * H; k++) {
    if (!inside[k] || isGlare[k]) {
      // Outside the nail or glare: fill with the base colour so edges stay clean.
      tex.data.set([color[0], color[1], color[2], inside[k] ? 255 : 0], k * 4);
      continue;
    }
    const f = clamp(meanL / Math.max(1, broad[k]), 0.8, 1.25);
    for (let c = 0; c < 3; c++) tex.data[k * 4 + c] = clamp(tex.data[k * 4 + c] * f, 0, 255);
  }

  return { id, kind, color, sparkle, texture: tex };
}

/** Draws a swatch preview (tip up) into a canvas. */
export function swatchToCanvas(swatch: Swatch): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = SWATCH_W;
  canvas.height = SWATCH_H;
  canvas.getContext("2d")?.putImageData(swatch.texture, 0, 0);
  return canvas;
}
