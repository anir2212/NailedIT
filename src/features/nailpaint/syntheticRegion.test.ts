import { describe, expect, it } from "vitest";
import { NAIL_SHAPES } from "@/types/nails";
import { SHAPE_WIDTH_SCALE } from "@/features/vision/nailShapes";
import { isValidNailQuad } from "./atlas";
import { rasterizeNailSilhouette, synthesizeNailRegion, widestSpan, type SyntheticMask } from "./syntheticRegion";

const W = 96;
const H = 160;

/** Row span (minX..maxX inclusive), or null for an empty row. */
function rowSpan(mask: SyntheticMask, y: number): [number, number] | null {
  let minX = -1;
  let maxX = -1;
  for (let x = 0; x < mask.w; x++) {
    if (!mask.data[y * mask.w + x]) continue;
    if (minX < 0) minX = x;
    maxX = x;
  }
  return minX < 0 ? null : [minX, maxX];
}

describe("rasterizeNailSilhouette", () => {
  it.each(NAIL_SHAPES)("%s produces a non-empty mask", (shape) => {
    const mask = rasterizeNailSilhouette(shape, W, H);
    expect(mask).not.toBeNull();
    const filled = mask!.data.reduce((n, v) => n + (v ? 1 : 0), 0);
    expect(filled).toBeGreaterThan(0);
    expect(filled).toBeLessThan(mask!.w * mask!.h);
  });

  it.each([
    [0, H],
    [-10, H],
    [NaN, H],
    [Infinity, H],
    [W, 0],
    [W, -5],
  ])("rejects a degenerate size (%p x %p) instead of an empty/NaN buffer", (w, h) => {
    expect(rasterizeNailSilhouette("oval", w, h)).toBeNull();
  });

  // "lipstick" is deliberately asymmetric (a one-sided slanted nail shape --
  // see its case in nailShapes.ts), so it is excluded from this check.
  const symmetricShapes = NAIL_SHAPES.filter((s) => s !== "lipstick");

  it.each(symmetricShapes)("%s is symmetric about the vertical centre line", (shape) => {
    const mask = rasterizeNailSilhouette(shape, W, H)!;
    let mismatched = 0;
    let filled = 0;
    for (let y = 0; y < mask.h; y++)
      for (let x = 0; x < mask.w; x++) {
        const v = mask.data[y * mask.w + x];
        const mirrored = mask.data[y * mask.w + (mask.w - 1 - x)];
        if (v) filled++;
        if (v !== mirrored) mismatched++;
      }
    // Allow a small amount of rounding noise at the mirrored boundary; the
    // shapes are defined with exactly mirrored fractions (see nailShapes.ts),
    // so the vast majority of pixels must match exactly.
    expect(mismatched / Math.max(1, filled)).toBeLessThan(0.03);
  });

  it("stiletto is narrower at the tip (top, declared convention) than at its widest point", () => {
    const mask = rasterizeNailSilhouette("stiletto", W, H)!;
    const tipRow = rowSpan(mask, 0) ?? rowSpan(mask, 1);
    expect(tipRow).not.toBeNull();
    const tipWidth = tipRow![1] - tipRow![0] + 1;
    const widest = widestSpan(mask);
    expect(tipWidth).toBeLessThan(widest * 0.5);
  });

  it("almond also tapers to a point at the tip, narrower than its widest point", () => {
    // Same check as stiletto above, for a second pointed shape -- guards
    // against the stiletto check passing by an unrelated coincidence.
    const mask = rasterizeNailSilhouette("almond", W, H)!;
    const tipRow = rowSpan(mask, 0) ?? rowSpan(mask, 1);
    expect(tipRow).not.toBeNull();
    const tipWidth = tipRow![1] - tipRow![0] + 1;
    const widest = widestSpan(mask);
    expect(tipWidth).toBeLessThan(widest * 0.5);
  });
});

describe("widestSpan", () => {
  it("is 0 for an empty mask", () => {
    expect(widestSpan({ x0: 0, y0: 0, w: 4, h: 4, data: new Uint8Array(16) })).toBe(0);
  });

  it("matches a hand-built mask", () => {
    const w = 5;
    const h = 1;
    const data = new Uint8Array(w * h);
    data.set([0, 1, 1, 1, 0]);
    expect(widestSpan({ x0: 0, y0: 0, w, h, data })).toBe(3);
  });
});

describe("synthesizeNailRegion", () => {
  it.each(NAIL_SHAPES)("%s produces a NailRegion that passes isValidNailQuad", (shape) => {
    const region = synthesizeNailRegion(shape, W, H);
    expect(region).not.toBeNull();
    expect(isValidNailQuad(region!)).toBe(true);
  });

  it("declares the art-space convention: cuticle at the bottom edge, tip at the top", () => {
    const region = synthesizeNailRegion("oval", W, H)!;
    expect(region.u).toEqual({ x: 0, y: -1 });
    expect(region.cuticle.y).toBeGreaterThan(region.tip.y);
    expect(region.tip.y).toBeCloseTo(0, 9);
    expect(region.cuticle.y).toBeCloseTo(H, 9);
  });

  it("marks the region as synthetic", () => {
    expect(synthesizeNailRegion("oval", W, H)!.method).toBe("synthetic");
  });

  it("rejects a degenerate size instead of producing NaN", () => {
    expect(synthesizeNailRegion("oval", 0, H)).toBeNull();
    expect(synthesizeNailRegion("oval", W, -1)).toBeNull();
    expect(synthesizeNailRegion("oval", NaN, H)).toBeNull();
  });

  it("respects SHAPE_WIDTH_SCALE: a shape with a scale entry gets a proportionally wider region.width", () => {
    // "flare" is the only shape with a SHAPE_WIDTH_SCALE override today.
    const scale = SHAPE_WIDTH_SCALE.flare!;
    expect(scale).not.toBe(1);
    const mask = rasterizeNailSilhouette("flare", W, H)!;
    const rawWidth = widestSpan(mask);
    const region = synthesizeNailRegion("flare", W, H)!;
    expect(region.width).toBeCloseTo(rawWidth * scale, 6);
    // Sanity: a shape with no override (scale 1) is unaffected.
    const ovalMask = rasterizeNailSilhouette("oval", W, H)!;
    const ovalRegion = synthesizeNailRegion("oval", W, H)!;
    expect(ovalRegion.width).toBeCloseTo(widestSpan(ovalMask), 6);
  });

  it("the mask's bounding box matches the requested image size", () => {
    const region = synthesizeNailRegion("square", W, H)!;
    expect(region.mask.x0).toBe(0);
    expect(region.mask.y0).toBe(0);
    expect(region.mask.w).toBe(W);
    expect(region.mask.h).toBe(H);
  });
});
