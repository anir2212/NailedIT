import { describe, it, expect } from "vitest";
import { artSourceRect, CENTER_CROP_FRACTION, findArtFocus, resolveArtFit } from "./renderer2d";

describe("resolveArtFit", () => {
  it("defaults to center-crop for a shared catalog photo", () => {
    expect(resolveArtFit({ image: "a.jpg" }, "Index")).toBe("center-crop");
    expect(resolveArtFit({ image: "a.jpg", perFinger: {} }, "Index")).toBe("center-crop");
  });
  it("uses full for per-finger crops and when perFinger exists", () => {
    const art = { image: "a.jpg", perFinger: { Index: "i.jpg" } };
    expect(resolveArtFit(art, "Index")).toBe("full");
    expect(resolveArtFit(art, "Ring")).toBe("full");
    expect(resolveArtFit(art, "Index", "center-crop")).toBe("full"); // per-finger always full
  });
  it("respects an explicit artFit for the shared image", () => {
    expect(resolveArtFit({ image: "a.jpg" }, "Index", "full")).toBe("full");
    expect(resolveArtFit(null, "Index")).toBe("center-crop");
  });
});

describe("artSourceRect", () => {
  it("full: cover-fits the whole image", () => {
    const r = artSourceRect(1000, 1000, 0.5, "full");
    expect(r).toEqual({ sx: 250, sy: 0, sw: 500, sh: 1000 });
  });
  it("center-crop: samples a small central window", () => {
    const r = artSourceRect(1000, 1000, 0.5, "center-crop");
    expect(r.sh).toBeCloseTo(1000 * CENTER_CROP_FRACTION);
    expect(r.sw).toBeCloseTo(500 * CENTER_CROP_FRACTION);
    expect(r.sx + r.sw / 2).toBeCloseTo(500);
    expect(r.sy + r.sh / 2).toBeCloseTo(500);
  });
  it("center-crop: follows the focus but stays inside the image", () => {
    const r = artSourceRect(1000, 800, 0.5, "center-crop", { x: 0.99, y: 0.01 });
    expect(r.sx + r.sw).toBeLessThanOrEqual(1000);
    expect(r.sy).toBeGreaterThanOrEqual(0);
  });
});

describe("findArtFocus", () => {
  const make = (w: number, h: number, isNail: (x: number, y: number) => boolean) => {
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const [r, g, b] = isNail(x, y) ? [20, 120, 60] : [220, 160, 130]; // green nail vs skin
        px[i] = r;
        px[i + 1] = g;
        px[i + 2] = b;
        px[i + 3] = 255;
      }
    return px;
  };
  it("returns the centre for uniform images", () => {
    expect(findArtFocus(make(64, 64, () => false), 64, 64)).toEqual({ x: 0.5, y: 0.5 });
  });
  it("moves towards a nail-coloured region off-centre", () => {
    const f = findArtFocus(make(64, 64, (x, y) => x > 38 && x < 52 && y > 14 && y < 34), 64, 64);
    expect(f.x).toBeGreaterThan(0.55);
    expect(f.y).toBeLessThan(0.45);
  });
  it("handles bad input", () => {
    expect(findArtFocus([], 0, 0)).toEqual({ x: 0.5, y: 0.5 });
  });
});
