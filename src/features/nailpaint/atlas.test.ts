import { describe, expect, it } from "vitest";
import { imageToCanonical, isValidNailQuad, type NailQuad } from "./atlas";

// Axis pointing "up" the image (image y grows downward): cuticle below,
// tip above, length 80px, width 40px -- the same convention segment.ts uses.
const quad: NailQuad = { u: { x: 0, y: -1 }, cuticle: { x: 50, y: 100 }, tip: { x: 50, y: 20 }, width: 40 };

describe("isValidNailQuad", () => {
  it("accepts a well-formed quad", () => {
    expect(isValidNailQuad(quad)).toBe(true);
  });

  it("rejects zero width", () => {
    expect(isValidNailQuad({ ...quad, width: 0 })).toBe(false);
  });

  it("rejects a near-zero-area quad (cuticle ~= tip)", () => {
    expect(isValidNailQuad({ ...quad, tip: { x: 50.1, y: 99.9 } })).toBe(false);
  });

  it("rejects a non-finite axis", () => {
    expect(isValidNailQuad({ ...quad, u: { x: NaN, y: -1 } })).toBe(false);
  });
});

describe("imageToCanonical", () => {
  it("maps a known quad to known normalised coordinates", () => {
    // Cuticle itself: s = 0, t = 0.
    expect(imageToCanonical(quad, quad.cuticle)).toEqual({ t: 0, s: 0 });
    // Tip itself: s = 1, t = 0.
    const atTip = imageToCanonical(quad, quad.tip)!;
    expect(atTip.s).toBeCloseTo(1, 9);
    expect(atTip.t).toBeCloseTo(0, 9);
    // Midpoint along the axis: s = 0.5, t = 0.
    const mid = imageToCanonical(quad, { x: 50, y: 60 })!;
    expect(mid.s).toBeCloseTo(0.5, 9);
    expect(mid.t).toBeCloseTo(0, 9);
    // Half a width to the right of the cuticle (perp(u) = (1, 0) here): t = 0.5, s = 0.
    const right = imageToCanonical(quad, { x: 70, y: 100 })!;
    expect(right.t).toBeCloseTo(0.5, 9);
    expect(right.s).toBeCloseTo(0, 9);
    // Half a width to the left: t = -0.5.
    const left = imageToCanonical(quad, { x: 30, y: 100 })!;
    expect(left.t).toBeCloseTo(-0.5, 9);
  });

  it("round-trips with swatch.ts's canonicalToImage convention", () => {
    // canonicalToImage(region, t, s) = cuticle + u*s*L + perp(u)*t*width.
    // Picking an arbitrary (t, s) and mapping forward by hand, then back
    // through imageToCanonical, should recover the same (t, s).
    const t0 = -0.2;
    const s0 = 0.73;
    const length = 80;
    const n = { x: -quad.u.y, y: quad.u.x };
    const p = {
      x: quad.cuticle.x + quad.u.x * s0 * length + n.x * t0 * quad.width,
      y: quad.cuticle.y + quad.u.y * s0 * length + n.y * t0 * quad.width,
    };
    const back = imageToCanonical(quad, p)!;
    expect(back.t).toBeCloseTo(t0, 9);
    expect(back.s).toBeCloseTo(s0, 9);
  });

  it("rejects a degenerate quad instead of producing NaN", () => {
    const degenerate: NailQuad = { ...quad, width: 0 };
    expect(imageToCanonical(degenerate, { x: 50, y: 50 })).toBeNull();
    const zeroLength: NailQuad = { ...quad, tip: { ...quad.cuticle } };
    expect(imageToCanonical(zeroLength, { x: 50, y: 50 })).toBeNull();
  });
});
