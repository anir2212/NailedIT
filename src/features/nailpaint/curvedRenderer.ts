/**
 * Thin glue: paints a per-finger design atlas (atlas.ts / swatch.ts) onto
 * live `NailPlacement` geometry (vision/nailGeometry.ts) using the
 * curvature-aware texture mapping and luminance-preserving composite in
 * curvedPlacement.ts.
 *
 * This file is the only place in the new pipeline that touches
 * canvas/ImageData -- the maths it calls is pure and unit tested separately
 * (curvature.test.ts, curvedPlacement.test.ts, atlas.test.ts). It is not
 * unit tested directly, for the same reason segment.ts/swatch.ts/paint.ts
 * aren't: this project's jsdom test environment has no `ImageData`
 * constructor.
 *
 * Cost note: this does a full per-pixel pass (shape rasterisation + two
 * box blurs + curved sampling) per nail, per call. Build the design atlas
 * once per upload (atlas.ts's buildDesignAtlas) and reuse the resulting
 * Swatch textures across frames -- never rebuild the atlas per frame.
 */
import { createNailPath } from "@/features/vision/nailShapes";
import type { NailPlacement } from "@/features/vision/nailGeometry";
import type { NailShape } from "@/types/nails";
import { clamp, luminance } from "./geometry";
import { boxBlur } from "./swatch";
import { compositeLuminance, isValidPlacement, sampleCurvedTexture, type PixelBuffer } from "./curvedPlacement";

export interface CurvedPaintOptions {
  shape: NailShape;
  /** 0 = flat (no foreshortening), 1 = strongly curved. See curvature.ts. */
  curvature: number;
  /** 0 = flat design colour only, 1 = full real-light modulation. */
  shading: number;
}

interface RgbaOut {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/**
 * Paints one nail from a design-atlas texture onto `out`, reading the
 * wearer's current luminance from `frame` (same size as `out`) so
 * highlights/shadows from the real hand survive. Mutates `out` in place;
 * does nothing for a degenerate placement or an empty alpha mask.
 */
export function paintCurvedNail(
  frame: PixelBuffer,
  out: RgbaOut,
  placement: NailPlacement,
  texture: PixelBuffer,
  opts: CurvedPaintOptions,
): void {
  if (!isValidPlacement(placement)) return;
  const W = out.width;
  const H = out.height;
  const w = placement.width;
  const h = placement.length;
  if (!(W > 0) || !(H > 0)) return;

  // Local frame: +y runs cuticle -> free edge, origin at the placement
  // centre (matches renderer2d.ts's drawNail convention).
  const theta = placement.angle - Math.PI / 2;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const toLocal = (gx: number, gy: number) => {
    const dx = gx - placement.center.x;
    const dy = gy - placement.center.y;
    return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
  };

  // Rasterise the shape alpha once, in the nail's own local box.
  const pad = 2;
  const bw = Math.max(1, Math.ceil(w) + pad * 2);
  const bh = Math.max(1, Math.ceil(h) + pad * 2);
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = bw;
  maskCanvas.height = bh;
  const mctx = maskCanvas.getContext("2d");
  if (!mctx) return;
  const path = createNailPath(opts.shape, w, h, -w / 2, -h / 2);
  mctx.translate(pad, pad);
  mctx.fillStyle = "#fff";
  mctx.fill(path);
  const alphaData = mctx.getImageData(0, 0, bw, bh).data;
  const alphaAt = (gx: number, gy: number) => {
    const l = toLocal(gx, gy);
    const mx = Math.round(l.x + w / 2 + pad);
    const my = Math.round(l.y + h / 2 + pad);
    if (mx < 0 || my < 0 || mx >= bw || my >= bh) return 0;
    return alphaData[(my * bw + mx) * 4 + 3] / 255;
  };

  // Bounding box of the rotated nail box in frame pixels.
  const corners = [
    { x: -w / 2, y: -h / 2 },
    { x: w / 2, y: -h / 2 },
    { x: -w / 2, y: h / 2 },
    { x: w / 2, y: h / 2 },
  ].map((c) => ({
    x: placement.center.x + c.x * cos - c.y * sin,
    y: placement.center.y + c.x * sin + c.y * cos,
  }));
  const x0 = clamp(Math.floor(Math.min(...corners.map((c) => c.x))) - 2, 0, W - 1);
  const y0 = clamp(Math.floor(Math.min(...corners.map((c) => c.y))) - 2, 0, H - 1);
  const x1 = clamp(Math.ceil(Math.max(...corners.map((c) => c.x))) + 2, 1, W);
  const y1 = clamp(Math.ceil(Math.max(...corners.map((c) => c.y))) + 2, 1, H);
  const bx = Math.max(1, x1 - x0);
  const by = Math.max(1, y1 - y0);

  // Pass 1: the real nail's own luminance, normalised-convolution blurred so
  // skin just outside the mask doesn't leak in (same technique as paint.ts).
  const lum = new Float32Array(bx * by);
  const wgt = new Float32Array(bx * by);
  const lums: number[] = [];
  for (let y = 0; y < by; y++)
    for (let x = 0; x < bx; x++) {
      const gx = x + x0;
      const gy = y + y0;
      const a = alphaAt(gx, gy);
      if (a <= 0.02) continue;
      const i = (gy * W + gx) * 4;
      const l = luminance(frame.data[i], frame.data[i + 1], frame.data[i + 2]);
      const k = y * bx + x;
      lum[k] = l;
      wgt[k] = 1;
      lums.push(l);
    }
  if (lums.length === 0) return;
  lums.sort((a, b) => a - b);
  const referenceLum = lums[Math.floor(lums.length / 2)];
  const radius = Math.max(1, Math.round(placement.width / 3));
  const num = boxBlur(lum, bx, by, radius);
  const den = boxBlur(wgt, bx, by, radius);
  const broad = new Float32Array(bx * by);
  for (let k = 0; k < broad.length; k++) broad[k] = den[k] > 1e-3 ? num[k] / den[k] : referenceLum;

  // Pass 2: curvature-warped texture sample + luminance-preserving composite.
  const px = [0, 0, 0, 0];
  for (let y = 0; y < by; y++)
    for (let x = 0; x < bx; x++) {
      const gx = x + x0;
      const gy = y + y0;
      const a = alphaAt(gx, gy);
      if (a <= 0.02) continue;
      const local = toLocal(gx, gy);
      const across = local.x / w;
      const along = clamp(local.y / h + 0.5, 0, 1);
      if (!sampleCurvedTexture(texture, across, along, opts.curvature, px)) continue;
      const designAlpha = px[3] / 255;
      const k = y * bx + x;
      const [r, g, b] = compositeLuminance([px[0], px[1], px[2]], broad[k], referenceLum, opts.shading);
      const oi = (gy * W + gx) * 4;
      const outA = a * designAlpha;
      out.data[oi] = out.data[oi] * (1 - outA) + r * outA;
      out.data[oi + 1] = out.data[oi + 1] * (1 - outA) + g * outA;
      out.data[oi + 2] = out.data[oi + 2] * (1 - outA) + b * outA;
    }
}

/** Paints every nail that has an atlas texture. Returns a new ImageData. */
export function paintCurvedHand(
  frame: ImageData,
  nails: { placement: NailPlacement; texture: PixelBuffer | null }[],
  opts: CurvedPaintOptions,
): ImageData {
  const out = new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height);
  for (const { placement, texture } of nails) if (texture) paintCurvedNail(frame, out, placement, texture, opts);
  return out;
}
