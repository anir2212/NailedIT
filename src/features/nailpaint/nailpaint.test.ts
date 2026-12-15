import { describe, expect, it } from "vitest";
import { orientAxis, rgbToLab, trimmedMean } from "./geometry";
import { measureMask, roundedNailMask } from "./segment";

describe("nail paint helpers", () => {
  it("orients an axis by hint, else upwards", () => {
    expect(orientAxis({ x: 0, y: 1 }, { x: 0, y: -1 })).toEqual({ x: -0, y: -1 });
    expect(orientAxis({ x: 0, y: 1 })).toEqual({ x: -0, y: -1 });
    expect(orientAxis({ x: -1, y: 0 })).toEqual({ x: 1, y: -0 });
  });

  it("computes robust means and Lab colours", () => {
    expect(trimmedMean([1, 2, 3, 4, 100], 0, 0.8)).toBe(2.5);
    const [L, a] = rgbToLab(255, 0, 0);
    expect(L).toBeCloseTo(53.2, 0);
    expect(a).toBeGreaterThan(70);
  });

  it("measures a nail mask along its axis", () => {
    const mask = roundedNailMask({ x: 50, y: 90 }, { x: 50, y: 30 }, 36, 100, 120);
    const m = measureMask(mask, { x: 0, y: -1 });
    expect(m).not.toBeNull();
    expect(m!.u.y).toBeLessThan(-0.99);
    expect(m!.tip.y).toBeLessThan(m!.cuticle.y);
    expect(Math.abs(m!.tip.y - m!.cuticle.y)).toBeGreaterThan(55);
    expect(m!.width).toBeGreaterThan(30);
    expect(m!.width).toBeLessThan(40);
  });
});
