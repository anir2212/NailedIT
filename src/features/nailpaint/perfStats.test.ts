import { describe, expect, it } from "vitest";
import {
  FRAME_BUDGET_30FPS_MS,
  FRAME_BUDGET_60FPS_MS,
  percentileOfSorted,
  summarizeFrameDurations,
} from "./perfStats";

describe("percentileOfSorted", () => {
  it("returns NaN for an empty array", () => {
    expect(percentileOfSorted([], 50)).toBeNaN();
  });

  it("returns the single value regardless of p", () => {
    expect(percentileOfSorted([7], 0)).toBe(7);
    expect(percentileOfSorted([7], 50)).toBe(7);
    expect(percentileOfSorted([7], 100)).toBe(7);
  });

  it("returns the min/max at p0/p100 for a known sorted array", () => {
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentileOfSorted(sorted, 0)).toBe(1);
    expect(percentileOfSorted(sorted, 100)).toBe(10);
  });

  it("interpolates p50 of an even-length array to the midpoint", () => {
    // n=10, rank = 0.5 * 9 = 4.5 -> interpolate between index 4 (5) and 5 (6)
    expect(percentileOfSorted([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5.5);
  });

  it("is monotonic non-decreasing in p", () => {
    const sorted = [2, 4, 4, 9, 11, 15, 20, 44, 81, 100];
    const ps = [0, 10, 25, 50, 75, 90, 95, 99, 100];
    let prev = -Infinity;
    for (const p of ps) {
      const v = percentileOfSorted(sorted, p);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it("clamps an out-of-range p instead of extrapolating", () => {
    const sorted = [1, 2, 3];
    expect(percentileOfSorted(sorted, -50)).toBe(percentileOfSorted(sorted, 0));
    expect(percentileOfSorted(sorted, 500)).toBe(percentileOfSorted(sorted, 100));
  });
});

describe("summarizeFrameDurations", () => {
  it("returns count 0 and NaN stats for an empty input", () => {
    const d = summarizeFrameDurations([]);
    expect(d.count).toBe(0);
    expect(d.p50).toBeNaN();
    expect(d.p95).toBeNaN();
    expect(d.p99).toBeNaN();
    expect(d.max).toBeNaN();
    expect(d.min).toBeNaN();
    expect(d.mean).toBeNaN();
    expect(d.over16).toBe(0);
    expect(d.over33).toBe(0);
  });

  it("drops non-finite samples instead of corrupting the summary", () => {
    const d = summarizeFrameDurations([1, 2, NaN, Infinity, -Infinity, 3]);
    expect(d.count).toBe(3);
    expect(d.min).toBe(1);
    expect(d.max).toBe(3);
  });

  it("returns count 0 when every sample is non-finite", () => {
    const d = summarizeFrameDurations([NaN, Infinity, -Infinity]);
    expect(d.count).toBe(0);
  });

  it("computes mean, min, max correctly on a known array", () => {
    const d = summarizeFrameDurations([1, 2, 3, 4, 5]);
    expect(d.count).toBe(5);
    expect(d.min).toBe(1);
    expect(d.max).toBe(5);
    expect(d.mean).toBe(3);
    expect(d.p50).toBe(3);
  });

  it("is insensitive to input order (sorts internally)", () => {
    const a = summarizeFrameDurations([5, 1, 4, 2, 3]);
    const b = summarizeFrameDurations([1, 2, 3, 4, 5]);
    expect(a).toEqual(b);
  });

  it("does not mutate its input array", () => {
    const input = [5, 1, 4, 2, 3];
    const copy = [...input];
    summarizeFrameDurations(input);
    expect(input).toEqual(copy);
  });

  it("counts frames over the 60fps and 30fps budgets correctly", () => {
    const d = summarizeFrameDurations([5, 10, 16, 17, 20, 34, 40]);
    // > 16.666...: 17, 20, 34, 40 -> 4
    expect(d.over16).toBe(4);
    // > 33.333...: 34, 40 -> 2
    expect(d.over33).toBe(2);
  });

  it("never counts a frame exactly at the budget as over", () => {
    const d = summarizeFrameDurations([FRAME_BUDGET_60FPS_MS, FRAME_BUDGET_30FPS_MS]);
    expect(d.over16).toBe(1); // the 33.3ms sample is over the 16.7ms budget
    expect(d.over33).toBe(0);
  });

  it("every p95/p99/max is a realistic worst case, never below p50", () => {
    const durations = Array.from({ length: 300 }, (_, i) => 10 + (i % 7 === 0 ? 25 : 0) + i * 0.01);
    const d = summarizeFrameDurations(durations);
    expect(d.p99).toBeGreaterThanOrEqual(d.p95);
    expect(d.p95).toBeGreaterThanOrEqual(d.p50);
    expect(d.max).toBeGreaterThanOrEqual(d.p99);
  });
});
