/**
 * Curvature-aware texture -> live-nail mapping, plus the "preserve the
 * wearer's own shading" composite. Pure maths only: everything here works
 * on plain pixel buffers and placement geometry, no canvas/DOM, so it is
 * directly unit testable (see curvedPlacement.test.ts). The thin canvas
 * glue that rasterises a nail's shape mask, reads the live frame and
 * iterates its pixels lives in curvedRenderer.ts.
 */
import { clamp, luminance } from "./geometry";
import { curvedColumn } from "./curvature";

/** A plain RGBA pixel buffer. ImageData satisfies this shape structurally,
 * but plain `{ width, height, data: Uint8ClampedArray }` objects do too --
 * which is what makes this module testable without a DOM `ImageData`. */
export interface PixelBuffer {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

const MIN_DIM_PX = 2;

/**
 * True when a placement (or any width/length pair) is well-formed enough to
 * texture: guards against dividing by (near) zero instead of propagating
 * NaN into the sampled texture coordinates.
 */
export function isValidPlacement(p: { width: number; length: number }): boolean {
  return Number.isFinite(p.width) && p.width >= MIN_DIM_PX && Number.isFinite(p.length) && p.length >= MIN_DIM_PX;
}

/**
 * Screen-space point, in the placement's own cuticle -> free-edge frame
 * (`across` in [-0.5, 0.5], `along` in [0, 1] cuticle -> free edge), to
 * normalised texture-space UV (`u` in [0, 1] left -> right, `v` in [0, 1]
 * tip -> cuticle -- the same convention swatch.ts's canonical texture
 * uses), with the horizontal curvature compression from curvature.ts
 * applied to `across`. Returns null for an out-of-range/non-finite input
 * instead of NaN.
 */
export function placementToTextureUV(across: number, along: number, curvature: number): { u: number; v: number } | null {
  if (!Number.isFinite(across) || !Number.isFinite(along)) return null;
  const warped = curvedColumn(clamp(across, -0.5, 0.5), curvature);
  return { u: warped + 0.5, v: 1 - clamp(along, 0, 1) };
}

/** Bilinear sample of an RGBA buffer at normalised (u, v) in [0, 1]^2. */
export function sampleBilinearRGBA(buf: PixelBuffer, u: number, v: number, out: number[]): void {
  const w = Math.max(1, buf.width);
  const h = Math.max(1, buf.height);
  const x = clamp(u * w - 0.5, 0, w - 1);
  const y = clamp(v * h - 0.5, 0, h - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const d = buf.data;
  for (let c = 0; c < 4; c++) {
    const a = d[(y0 * w + x0) * 4 + c] * (1 - fx) + d[(y0 * w + x1) * 4 + c] * fx;
    const b = d[(y1 * w + x0) * 4 + c] * (1 - fx) + d[(y1 * w + x1) * 4 + c] * fx;
    out[c] = a * (1 - fy) + b * fy;
  }
}

/**
 * Samples a normalised design texture for a screen point on a curved nail.
 * `out` receives [r, g, b, a]. Returns false (and leaves `out` untouched)
 * for an out-of-range input, rather than writing NaN.
 */
export function sampleCurvedTexture(tex: PixelBuffer, across: number, along: number, curvature: number, out: number[]): boolean {
  const uv = placementToTextureUV(across, along, curvature);
  if (!uv) return false;
  sampleBilinearRGBA(tex, uv.u, uv.v, out);
  return true;
}

/**
 * "Preserve the wearer's own shading": modulate the design colour's
 * luminance by the ratio between the real nail's observed luminance at this
 * pixel (`frameLum`) and a reference luminance for the whole nail
 * (`referenceLum`, e.g. its trimmed/median luminance), while leaving the
 * design's own hue and chroma alone (every channel is scaled by the same
 * factor, so R:G:B ratios -- and therefore hue -- are preserved exactly
 * outside of clamping). `strength` in [0, 1] blends between the flat design
 * colour (0) and full real-light modulation (1).
 */
export function compositeLuminance(
  design: readonly [number, number, number],
  frameLum: number,
  referenceLum: number,
  strength = 1,
): [number, number, number] {
  const ref = Math.max(1, Number.isFinite(referenceLum) ? referenceLum : 1);
  const observed = Number.isFinite(frameLum) ? frameLum : ref;
  const ratio = clamp(observed / ref, 0.4, 1.8);
  const mix = 1 + (ratio - 1) * clamp(strength, 0, 1);
  return [clamp(design[0] * mix, 0, 255), clamp(design[1] * mix, 0, 255), clamp(design[2] * mix, 0, 255)];
}

export { luminance as rgbLuminance };
