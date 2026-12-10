import { describe, expect, it } from "vitest";
import { curvedColumn, MAX_CURVATURE_PHI } from "./curvature";

describe("curvedColumn", () => {
  it("is the identity at zero strength", () => {
    for (const t of [-0.5, -0.3, -0.05, 0, 0.1, 0.4, 0.5]) {
      expect(curvedColumn(t, 0)).toBeCloseTo(t, 9);
    }
  });

  it("fixes the centre and the two edges", () => {
    for (const strength of [0.2, 0.5, 0.9, 1]) {
      expect(curvedColumn(0, strength)).toBeCloseTo(0, 9);
      expect(curvedColumn(0.5, strength)).toBeCloseTo(0.5, 6);
      expect(curvedColumn(-0.5, strength)).toBeCloseTo(-0.5, 6);
    }
  });

  it("is monotonically increasing across the full width", () => {
    for (const strength of [0, 0.25, 0.6, 1]) {
      let prev = -Infinity;
      for (let t = -0.5; t <= 0.5 + 1e-9; t += 0.01) {
        const v = curvedColumn(t, strength);
        expect(v).toBeGreaterThanOrEqual(prev);
        prev = v;
      }
    }
  });

  it("is an odd (symmetric) function of t", () => {
    for (const strength of [0.3, 0.7, 1]) {
      for (const t of [0.05, 0.2, 0.4, 0.49]) {
        expect(curvedColumn(-t, strength)).toBeCloseTo(-curvedColumn(t, strength), 9);
      }
    }
  });

  it("compresses edge columns more than centre columns", () => {
    const eps = 1e-4;
    const slopeAt = (t: number, strength: number) =>
      (curvedColumn(t + eps, strength) - curvedColumn(t - eps, strength)) / (2 * eps);
    for (const strength of [0.3, 0.6, 1]) {
      const centreSlope = slopeAt(0, strength);
      const edgeSlope = slopeAt(0.47, strength);
      // Larger slope at the edge means more texture is sampled per unit of
      // screen width there than at the centre -- i.e. the design is visually
      // squeezed near the edges, the way a real curved nail foreshortens.
      expect(edgeSlope).toBeGreaterThan(centreSlope);
    }
    // No curvature => no compression difference.
    const flatCentre = slopeAt(0, 0);
    const flatEdge = slopeAt(0.47, 0);
    expect(flatEdge).toBeCloseTo(flatCentre, 6);
  });

  it("never returns NaN or an out-of-range value, even for extreme input", () => {
    const weird = [NaN, Infinity, -Infinity, 5, -5, 0.5, -0.5];
    for (const t of weird) {
      for (const strength of [NaN, -1, 0, 0.5, 1, 2]) {
        const v = curvedColumn(t, strength);
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(-0.5 - 1e-9);
        expect(v).toBeLessThanOrEqual(0.5 + 1e-9);
      }
    }
  });

  it("keeps the cross-section half-angle short of the asin singularity", () => {
    expect(MAX_CURVATURE_PHI).toBeLessThan(Math.PI / 2);
  });
});
