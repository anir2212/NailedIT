/**
 * Per-nail "design atlas": singles out, from one inspiration photo, a
 * normalised texture for each finger that has a detected nail region.
 *
 * This reuses the oriented-quad <-> canonical-nail-space warp that already
 * exists in segment.ts (NailRegion) and swatch.ts (canonicalToImage /
 * extractSwatch) -- it is not reimplemented here. This module only:
 *  - drives that warp once per finger to build a `DesignAtlas`, and
 *  - guards against a degenerate (near-zero width or length) nail quad,
 *    which the existing warp would otherwise divide by to produce NaN.
 *
 * Precompute the atlas once per uploaded design -- never per frame.
 */
import type { Finger } from "@/types/nails";
import { len, sub, type Vec } from "./geometry";
import type { NailRegion } from "./segment";
import { extractSwatch, type Swatch } from "./swatch";

export type DesignAtlas = Partial<Record<Finger, Swatch>>;

/** The oriented-quad shape that both NailRegion and a plain prior share. */
export interface NailQuad {
  u: Vec;
  cuticle: Vec;
  tip: Vec;
  width: number;
}

/** Below this, a quad is treated as degenerate rather than warped. */
const MIN_SPAN_PX = 2;

/**
 * True when a nail quad is well-formed enough to warp into normalised
 * space: finite axis, and a width and length of at least a couple of
 * pixels. A degenerate quad (zero width, zero length, or coincident
 * cuticle/tip) is rejected here instead of producing NaN/Infinity
 * downstream.
 */
export function isValidNailQuad(q: NailQuad): boolean {
  if (!Number.isFinite(q.u.x) || !Number.isFinite(q.u.y)) return false;
  if (!Number.isFinite(q.width) || q.width < MIN_SPAN_PX) return false;
  if (!Number.isFinite(q.cuticle.x) || !Number.isFinite(q.cuticle.y)) return false;
  if (!Number.isFinite(q.tip.x) || !Number.isFinite(q.tip.y)) return false;
  const length = len(sub(q.tip, q.cuticle));
  return Number.isFinite(length) && length >= MIN_SPAN_PX;
}

/**
 * Normalised nail-space coordinates of an image point `p`, for a given
 * quad: `t` across in [-0.5, 0.5] (perpendicular to the nail axis), `s`
 * along in [0, 1] from cuticle (0) to tip (1). This is the inverse of
 * swatch.ts's `canonicalToImage`. Returns null for a degenerate quad
 * instead of dividing by (near) zero.
 */
export function imageToCanonical(q: NailQuad, p: Vec): { t: number; s: number } | null {
  if (!isValidNailQuad(q)) return null;
  const length = len(sub(q.tip, q.cuticle));
  const n: Vec = { x: -q.u.y, y: q.u.x }; // perp(u), matches geometry.ts's perp()
  const d = sub(p, q.cuticle);
  const s = (d.x * q.u.x + d.y * q.u.y) / length;
  const t = (d.x * n.x + d.y * n.y) / q.width;
  if (!Number.isFinite(s) || !Number.isFinite(t)) return null;
  return { t, s };
}

/**
 * Builds a per-finger design atlas from one inspiration photo: a normalised
 * texture (see swatch.ts's Swatch) for every finger that has a non-
 * degenerate detected NailRegion. Fingers with a missing or degenerate
 * region are simply absent from the result.
 *
 * Thin wrapper over swatch.ts's `extractSwatch` (the actual canonical-space
 * resample + colour/glitter analysis) -- not unit tested directly, for the
 * same reason `extractSwatch` itself isn't: this project's jsdom test
 * environment has no `ImageData` constructor (verified: `typeof ImageData`
 * is `undefined` under vitest here), so any test would have to run in a
 * real browser. The pure, degenerate-input-safe maths above
 * (`isValidNailQuad`, `imageToCanonical`) is tested numerically instead.
 */
export function buildDesignAtlas(img: ImageData, regions: Partial<Record<Finger, NailRegion>>): DesignAtlas {
  const atlas: DesignAtlas = {};
  for (const finger of Object.keys(regions) as Finger[]) {
    const region = regions[finger];
    if (!region || !isValidNailQuad(region)) continue;
    atlas[finger] = extractSwatch(img, region, `atlas-${finger}`);
  }
  return atlas;
}
