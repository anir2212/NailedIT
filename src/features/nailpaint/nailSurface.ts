/**
 * One model of a nail, used in both directions: reading a design off a photo
 * and laying it onto someone else's nail.
 *
 * The nail is a strip of a cylinder running cuticle -> tip. Its cross-section
 * covers +/-HALF_ARC of the circle, and the finger may be rolled sideways, which
 * hides one side and squeezes the other. Positions on the nail are:
 *   column 0..1  across the unrolled strip
 *   s      0..1  cuticle -> tip
 * Positions in the photo, relative to the fitted axis, are:
 *   x  pixels sideways (towards perp(u)),  y  pixels from the cuticle
 *
 * Roll is estimated from a single photo, so it is approximate. Pure maths only.
 */
import { add, clamp, dot, norm, orientAxis, perp, scale, sub, type Vec } from "./geometry";

export const HALF_ARC = 1.0;
const EDGE = Math.PI / 2 - 0.02;
const MAX_ROLL = 1.05;
/** Width / length of a typical natural nail seen straight on. */
export const TYPICAL_ASPECT = 0.82;
const ROWS = 64;

/** Soft mask (0..1) covering one nail, positioned inside its photo. */
export interface NailMask {
  x0: number;
  y0: number;
  w: number;
  h: number;
  data: ArrayLike<number>;
}

export interface NailFit {
  cuticle: Vec;
  /** Unit vector, cuticle -> tip. */
  u: Vec;
  length: number;
  /** Leftmost and rightmost photo x of the nail. */
  left: number;
  right: number;
  /** Photo x of the outline at evenly spaced s; row 0 is the cuticle. */
  rows: { left: number; right: number }[];
  /** Radians. Positive when the nail faces towards perp(u). */
  roll: number;
}

/** Finger joint line from hand landmarks, in photo pixels. */
export interface FingerHint {
  joint: Vec;
  tip: Vec;
}

/** The part of the arc the camera can see, as angles on the nail. */
const visibleArc = (roll: number) => ({ from: Math.max(-HALF_ARC, -EDGE - roll), to: Math.min(HALF_ARC, EDGE - roll) });

/** Photo x -> column on the unrolled nail. Values outside 0..1 are off the nail. */
export function xToColumn(x: number, fit: Pick<NailFit, "left" | "right" | "roll">): number {
  const { from, to } = visibleArc(fit.roll);
  const a = Math.sin(from + fit.roll);
  const b = Math.sin(to + fit.roll);
  const f = (x - fit.left) / Math.max(1e-6, fit.right - fit.left);
  const angleOf = (g: number) => Math.asin(clamp(a + (b - a) * g, -1, 1)) - fit.roll;
  // Past the outline, continue linearly so callers can tell inside from outside.
  if (f < 0) return (from + HALF_ARC) / (2 * HALF_ARC) + f;
  if (f > 1) return (to + HALF_ARC) / (2 * HALF_ARC) + (f - 1);
  return (angleOf(f) + HALF_ARC) / (2 * HALF_ARC);
}

/** Column on the unrolled nail -> photo x. Hidden columns land on the visible edge. */
export function columnToX(column: number, fit: Pick<NailFit, "left" | "right" | "roll">): number {
  const { from, to } = visibleArc(fit.roll);
  const a = Math.sin(from + fit.roll);
  const b = Math.sin(to + fit.roll);
  const angle = clamp((column * 2 - 1) * HALF_ARC, from, to);
  return fit.left + ((Math.sin(angle + fit.roll) - a) / Math.max(1e-6, b - a)) * (fit.right - fit.left);
}

/** 1 where the surface faces the camera, falling to 0 where it turns away. */
export const facing = (column: number, roll: number) =>
  Math.max(0, Math.cos(clamp((column * 2 - 1) * HALF_ARC, -HALF_ARC, HALF_ARC) + roll));

export const toPhoto = (fit: NailFit, x: number, y: number): Vec => add(add(fit.cuticle, scale(fit.u, y)), scale(perp(fit.u), x));

export const toLocal = (fit: NailFit, p: Vec): Vec => {
  const d = sub(p, fit.cuticle);
  return { x: dot(d, perp(fit.u)), y: dot(d, fit.u) };
};

/** Outline x at a fractional s, interpolated between rows. */
export function rowAt(rows: { left: number; right: number }[], s: number): { left: number; right: number } {
  const f = clamp(s, 0, 1) * (rows.length - 1);
  const i = Math.min(rows.length - 2, Math.floor(f));
  const k = f - i;
  return {
    left: rows[i].left * (1 - k) + rows[i + 1].left * k,
    right: rows[i].right * (1 - k) + rows[i + 1].right * k,
  };
}

/** How far a nail has rolled, from how narrow it looks and which side of the finger it sits on. */
export function estimateRoll(width: number, length: number, offset: number | null): number {
  if (offset === null) return 0; // Without the finger there is no telling which way.
  const trueWidth = Math.max(width, length * TYPICAL_ASPECT);
  const fingerRadius = trueWidth / 1.48;
  const fromOffset = Math.asin(clamp(Math.abs(offset) / fingerRadius, 0, 0.95));
  // Widest roll whose projected width still explains what we see.
  const seen = width / (length * TYPICAL_ASPECT);
  let fromAspect = 0;
  for (let r = 0; r <= MAX_ROLL; r += 0.02) {
    const { from, to } = visibleArc(r);
    if ((Math.sin(to + r) - Math.sin(from + r)) / (2 * Math.sin(HALF_ARC)) < seen) break;
    fromAspect = r;
  }
  // Landmarks are noisy and nail proportions vary, so only believe what both support.
  const amount = Math.min(fromOffset, fromAspect);
  return amount < 0.15 ? 0 : Math.sign(offset) * Math.min(MAX_ROLL, amount);
}

/**
 * A nail read at a slant gives a skewed design. Nails mirror about their own
 * middle line, so this looks near the fitted direction for the line the outline
 * mirrors about best, and keeps the old one unless the new one is clearly better.
 */
export function straighten(mask: NailMask, fit: NailFit): NailFit {
  const points: Vec[] = [];
  const skip = Math.max(1, Math.round(Math.sqrt((mask.w * mask.h) / 4000)));
  for (let y = 0; y < mask.h; y += skip) for (let x = 0; x < mask.w; x += skip) if (mask.data[y * mask.w + x] >= 0.5) points.push({ x, y });
  if (points.length < 50) return fit;
  const mx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const my = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  const start = Math.atan2(fit.u.y, fit.u.x);
  const mirrored = (turn: number) => {
    const [ux, uy] = [Math.cos(start + turn), Math.sin(start + turn)];
    let hits = 0;
    for (const p of points) {
      const along = (p.x - mx) * ux + (p.y - my) * uy;
      const x = Math.round(2 * (mx + along * ux) - p.x);
      const y = Math.round(2 * (my + along * uy) - p.y);
      if (x >= 0 && y >= 0 && x < mask.w && y < mask.h && mask.data[y * mask.w + x] >= 0.5) hits++;
    }
    return hits / points.length;
  };
  let best = 0;
  let score = mirrored(0) + 0.01;
  for (let turn = -0.5; turn <= 0.5; turn += 0.035) {
    const here = mirrored(turn) - 0.02 * Math.abs(turn);
    if (here > score) [score, best] = [here, turn];
  }
  const straight = best ? fitNail(mask, null, { x: Math.cos(start + best), y: Math.sin(start + best) }) : null;
  return straight ? { ...straight, roll: fit.roll } : fit;
}

/** Fits the surface to a nail mask. Returns null when the mask is too small to use. */
export function fitNail(mask: NailMask, finger?: FingerHint | null, axis?: Vec): NailFit | null {
  let total = 0;
  let mx = 0;
  let my = 0;
  for (let y = 0; y < mask.h; y++)
    for (let x = 0; x < mask.w; x++) {
      const v = mask.data[y * mask.w + x];
      if (v < 0.5) continue;
      total++;
      mx += x;
      my += y;
    }
  if (total < 30) return null;
  mx /= total;
  my /= total;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let y = 0; y < mask.h; y++)
    for (let x = 0; x < mask.w; x++) {
      if (mask.data[y * mask.w + x] < 0.5) continue;
      xx += (x - mx) ** 2;
      yy += (y - my) ** 2;
      xy += (x - mx) * (y - my);
    }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  const spread = Math.hypot(xx - yy, 2 * xy);
  const elongation = Math.sqrt((xx + yy + spread) / Math.max(1e-6, xx + yy - spread));
  const hint = finger ? norm(sub(finger.tip, finger.joint)) : null;
  let u = orientAxis({ x: Math.cos(angle), y: Math.sin(angle) }, hint);
  // A roundish nail has no reliable long axis, and a wide one has the wrong one.
  if (hint && (elongation < 1.2 || dot(u, hint) < Math.cos(0.5))) u = hint;
  else if (hint) u = norm(add(u, hint));
  if (axis) u = axis;

  const center = { x: mask.x0 + mx, y: mask.y0 + my };
  const side = perp(u);
  const alongs: number[] = [];
  const points: Vec[] = [];
  for (let y = 0; y < mask.h; y++)
    for (let x = 0; x < mask.w; x++) {
      if (mask.data[y * mask.w + x] < 0.5) continue;
      const d = { x: mask.x0 + x - center.x, y: mask.y0 + y - center.y };
      const p = { x: dot(d, side), y: dot(d, u) };
      points.push(p);
      alongs.push(p.y);
    }
  let low = Infinity;
  let high = -Infinity;
  for (const a of alongs) {
    low = Math.min(low, a);
    high = Math.max(high, a);
  }
  low -= 0.5;
  high += 0.5;
  const length = high - low;
  const rows = Array.from({ length: ROWS }, () => ({ left: Infinity, right: -Infinity }));
  for (const p of points) {
    // Each pixel covers a span of rows, so small masks leave no gaps.
    const first = clamp(Math.floor(((p.y - 0.7 - low) / length) * (ROWS - 1)), 0, ROWS - 1);
    const last = clamp(Math.ceil(((p.y + 0.7 - low) / length) * (ROWS - 1)), 0, ROWS - 1);
    for (let i = first; i <= last; i++) {
      rows[i].left = Math.min(rows[i].left, p.x - 0.5);
      rows[i].right = Math.max(rows[i].right, p.x + 0.5);
    }
  }
  for (let i = 1; i < ROWS; i++) if (rows[i].left > rows[i].right) rows[i] = { ...rows[i - 1] };
  const left = Math.min(...rows.map((r) => r.left));
  const right = Math.max(...rows.map((r) => r.right));
  const width = right - left;
  if (length < 5 || width < 3) return null;

  const offset = finger ? dot(sub(center, finger.joint), perp(hint!)) : null;
  return {
    cuticle: add(center, scale(u, low)),
    u,
    length,
    left,
    right,
    rows,
    roll: estimateRoll(width, length, offset),
  };
}

/** The same nail read from the other end, for when the direction was guessed wrong. */
export function turnAround(fit: NailFit): NailFit {
  return {
    cuticle: add(fit.cuticle, scale(fit.u, fit.length)),
    u: scale(fit.u, -1),
    length: fit.length,
    left: -fit.right,
    right: -fit.left,
    rows: [...fit.rows].reverse().map((r) => ({ left: -r.right, right: -r.left })),
    roll: -fit.roll,
  };
}
