import { describe, expect, it } from "vitest";
import {
  compositeLuminance,
  isValidPlacement,
  placementToTextureUV,
  sampleBilinearRGBA,
  sampleCurvedTexture,
  type PixelBuffer,
} from "./curvedPlacement";

describe("isValidPlacement", () => {
  it("accepts a normal placement", () => {
    expect(isValidPlacement({ width: 20, length: 60 })).toBe(true);
  });
  it("rejects zero or non-finite width/length", () => {
    expect(isValidPlacement({ width: 0, length: 60 })).toBe(false);
    expect(isValidPlacement({ width: 20, length: 0 })).toBe(false);
    expect(isValidPlacement({ width: NaN, length: 60 })).toBe(false);
    expect(isValidPlacement({ width: 20, length: Infinity })).toBe(false);
  });
});

describe("placementToTextureUV", () => {
  it("maps the centre and edges at zero curvature", () => {
    expect(placementToTextureUV(0, 0, 0)).toEqual({ u: 0.5, v: 1 });
    expect(placementToTextureUV(-0.5, 1, 0)).toEqual({ u: 0, v: 0 });
    expect(placementToTextureUV(0.5, 1, 0)).toEqual({ u: 1, v: 0 });
  });
  it("uses the cuticle(0) -> free-edge(1) => tip(0) -> cuticle(1) texture-row convention", () => {
    // along = 0 is the cuticle, which sits at the bottom of the canonical
    // texture (v = 1); along = 1 is the free edge / tip, at the top (v = 0).
    expect(placementToTextureUV(0, 0, 0)!.v).toBe(1);
    expect(placementToTextureUV(0, 1, 0)!.v).toBe(0);
  });
  it("rejects non-finite input instead of returning NaN", () => {
    expect(placementToTextureUV(NaN, 0.5, 0)).toBeNull();
    expect(placementToTextureUV(0.1, NaN, 0)).toBeNull();
  });
});

describe("sampleBilinearRGBA / sampleCurvedTexture", () => {
  const checkerboard: PixelBuffer = {
    width: 2,
    height: 2,
    // top-left red, top-right green, bottom-left blue, bottom-right white
    data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]),
  };

  it("samples exact texel centres", () => {
    const out: number[] = [];
    sampleBilinearRGBA(checkerboard, 0.25, 0.25, out);
    expect(out).toEqual([255, 0, 0, 255]);
    sampleBilinearRGBA(checkerboard, 0.75, 0.25, out);
    expect(out).toEqual([0, 255, 0, 255]);
  });

  it("interpolates between texels", () => {
    const out: number[] = [];
    sampleBilinearRGBA(checkerboard, 0.5, 0.25, out); // halfway between red and green
    expect(out[0]).toBeCloseTo(127.5, 0);
    expect(out[1]).toBeCloseTo(127.5, 0);
  });

  it("sampleCurvedTexture at curvature 0 matches a direct bilinear sample", () => {
    const direct: number[] = [];
    sampleBilinearRGBA(checkerboard, 0.5, 0.75, direct); // u=0.5 <-> across=0, v=0.75 <-> along=0.25
    const out: number[] = [];
    const ok = sampleCurvedTexture(checkerboard, 0, 0.25, 0, out);
    expect(ok).toBe(true);
    expect(out).toEqual(direct);
  });

  it("curvature shifts the sampled column near the edge but not at the centre", () => {
    // A wide horizontal ramp so a shifted sample column reads a different
    // value (the 2x2 checkerboard above is too coarse: most of its width
    // range clamps to the same edge texel).
    const w = 40;
    const ramp: PixelBuffer = { width: w, height: 1, data: new Uint8ClampedArray(w * 4) };
    for (let x = 0; x < w; x++) {
      const v = Math.round((x / (w - 1)) * 255);
      (ramp.data as Uint8ClampedArray).set([v, v, v, 255], x * 4);
    }

    const flat: number[] = [];
    const curved: number[] = [];
    sampleCurvedTexture(ramp, 0, 0.5, 0, flat);
    sampleCurvedTexture(ramp, 0, 0.5, 1, curved);
    expect(curved[0]).toBeCloseTo(flat[0], 6); // centre column is a fixed point of curvedColumn

    const flatEdge: number[] = [];
    const curvedEdge: number[] = [];
    sampleCurvedTexture(ramp, 0.4, 0.5, 0, flatEdge);
    sampleCurvedTexture(ramp, 0.4, 0.5, 1, curvedEdge);
    expect(curvedEdge[0]).not.toBeCloseTo(flatEdge[0], 3);
  });

  it("returns false for a non-finite screen position", () => {
    const out = [0, 0, 0, 0];
    expect(sampleCurvedTexture(checkerboard, NaN, 0.5, 0.5, out)).toBe(false);
  });
});

describe("compositeLuminance", () => {
  const design: [number, number, number] = [100, 40, 60];

  it("leaves the design colour unchanged when the frame matches the reference", () => {
    expect(compositeLuminance(design, 100, 100, 1)).toEqual(design);
  });

  it("brightens the design where the real nail is lit more brightly", () => {
    const [r, g, b] = compositeLuminance(design, 150, 100, 1);
    expect(r).toBeGreaterThan(design[0]);
    expect(g).toBeGreaterThan(design[1]);
    expect(b).toBeGreaterThan(design[2]);
  });

  it("darkens the design where the real nail is in shadow", () => {
    const [r, g, b] = compositeLuminance(design, 60, 100, 1);
    expect(r).toBeLessThan(design[0]);
    expect(g).toBeLessThan(design[1]);
    expect(b).toBeLessThan(design[2]);
  });

  it("strength 0 ignores the frame entirely", () => {
    expect(compositeLuminance(design, 255, 10, 0)).toEqual(design);
  });

  it("preserves the design's hue (every channel scaled by the same factor)", () => {
    const [r, g, b] = compositeLuminance(design, 130, 100, 1); // ratio 1.3, well short of the clamp
    const scale = r / design[0];
    expect(g / design[1]).toBeCloseTo(scale, 6);
    expect(b / design[2]).toBeCloseTo(scale, 6);
  });

  it("clamps to [0, 255] and never returns NaN", () => {
    const [r, g, b] = compositeLuminance([250, 250, 250], 1000, 1, 1);
    for (const c of [r, g, b]) {
      expect(Number.isFinite(c)).toBe(true);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(255);
    }
  });
});
