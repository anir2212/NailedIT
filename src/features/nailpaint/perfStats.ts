/**
 * Pure statistics helpers for summarising a frame-time distribution (e.g. a
 * sustained requestAnimationFrame loop's per-frame paint cost).
 *
 * An average hides exactly the thing that causes a dropped frame: a single
 * slow frame (a GC pause, a cache miss, a canvas state flush) shows up in
 * the tail, not the mean. This module always reports percentiles plus how
 * many frames blew a 60fps or 30fps budget, so "fast on average" can never
 * stand in for "safe at a live frame rate" -- see
 * docs/AR_DESIGN_TRANSFER.md's frame-loop measurement section for why this
 * was required rather than optional.
 *
 * No DOM, no canvas, no timers: this only summarises an array of numbers
 * someone else measured, so it is directly unit testable.
 */

/** 1000 / 60, the per-frame budget for 60fps. */
export const FRAME_BUDGET_60FPS_MS = 1000 / 60;

/** 1000 / 30, the per-frame budget for 30fps. */
export const FRAME_BUDGET_30FPS_MS = 1000 / 30;

export interface FrameDistribution {
  /** Number of finite samples actually summarised (non-finite inputs are dropped). */
  count: number;
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
  mean: number;
  /** Frames whose duration exceeded the 60fps (16.7ms) budget. */
  over16: number;
  /** Frames whose duration exceeded the 30fps (33.3ms) budget. */
  over33: number;
}

const EMPTY: FrameDistribution = {
  count: 0,
  p50: NaN,
  p95: NaN,
  p99: NaN,
  min: NaN,
  max: NaN,
  mean: NaN,
  over16: 0,
  over33: 0,
};

/**
 * Nearest-rank-with-linear-interpolation percentile of an already
 * ascending-sorted array (`p` in [0, 100], clamped). Does not sort or
 * mutate its input -- callers that need several percentiles of the same
 * data should sort once (see `summarizeFrameDurations`) rather than re-sort
 * per call. Returns `NaN` for an empty array instead of throwing.
 */
export function percentileOfSorted(sorted: readonly number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  if (n === 1) return sorted[0];
  const clampedP = Math.min(100, Math.max(0, Number.isFinite(p) ? p : 0));
  const rank = (clampedP / 100) * (n - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const frac = rank - lo;
  return sorted[lo] + (sorted[hi] - sorted[lo]) * frac;
}

/**
 * Summarises a list of per-frame durations (milliseconds) into the
 * distribution a frame-loop measurement needs: p50/p95/p99/max (not just a
 * mean), plus how many frames exceeded a 60fps or 30fps budget. Non-finite
 * entries (`NaN`/`±Infinity`, which a timing bug could otherwise smuggle
 * in) are dropped rather than corrupting the sort or the budget counts. An
 * empty or all-non-finite input returns `count: 0` and `NaN` percentiles
 * rather than throwing.
 */
export function summarizeFrameDurations(durationsMs: readonly number[]): FrameDistribution {
  const finite = durationsMs.filter((d) => Number.isFinite(d));
  if (finite.length === 0) return { ...EMPTY };
  const sorted = [...finite].sort((a, b) => a - b);
  const n = sorted.length;
  let sum = 0;
  let over16 = 0;
  let over33 = 0;
  for (const d of sorted) {
    sum += d;
    if (d > FRAME_BUDGET_60FPS_MS) over16++;
    if (d > FRAME_BUDGET_30FPS_MS) over33++;
  }
  return {
    count: n,
    p50: percentileOfSorted(sorted, 50),
    p95: percentileOfSorted(sorted, 95),
    p99: percentileOfSorted(sorted, 99),
    min: sorted[0],
    max: sorted[n - 1],
    mean: sum / n,
    over16,
    over33,
  };
}
