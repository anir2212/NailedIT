import { describe, expect, it } from "vitest";
import { fitNail, type NailMask } from "./nailSurface";
import { shoulders, wearDesign, type DesignTexture } from "./nailTryOn";

/** A nail that is narrow at the cuticle (bottom) and widest near its tip. */
const size = 200;
const halfWidth = (y: number) => (y < 60 || y > 150 ? 0 : 18 + 22 * Math.min(1, (150 - y) / 55));
const mask: NailMask = { x0: 0, y0: 0, w: size, h: size, data: Float32Array.from({ length: size * size }, (_, k) => (Math.abs((k % size) - 100) < halfWidth(Math.floor(k / size)) ? 1 : 0)) };
const skin = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4).map((_, i) => [150, 110, 85, 255][i % 4]) };
const white: DesignTexture = { width: 64, height: 96, data: new Uint8ClampedArray(64 * 96 * 4).fill(255), aspect: 1.7, form: { widths: Array(48).fill(1), aspect: 2 } };

describe("press-on on a nail that narrows to the cuticle", () => {
  const fit = fitNail(mask, { joint: { x: 100, y: 190 }, tip: { x: 100, y: 70 } })!;
  it("knows where the nail reaches full width", () => {
    expect(shoulders(fit).left).toBeGreaterThan(0.4);
    expect(shoulders(fit).right).toBeGreaterThan(0.4);
  });
  it("stays off the skin beside the cuticle and still covers the nail", () => {
    const out = { ...skin, data: skin.data.slice() };
    wearDesign(skin, out, mask, fit, white, { mode: "press-on", shape: "design", length: "medium", shading: 0, look: { around: 0, along: 0, from: { x: 0, y: -1 }, spare: 0, hardness: 0.3, blur: 0.5, grain: 0 } });
    const painted = (x: number, y: number) => out.data[(y * size + x) * 4 + 2] > 150;
    for (const y of [120, 130, 140]) {
      expect(painted(Math.round(100 - halfWidth(y) - 5), y)).toBe(false);
      expect(painted(Math.round(100 + halfWidth(y) + 5), y)).toBe(false);
      expect(painted(Math.round(100 - halfWidth(y) + 5), y)).toBe(true);
      expect(painted(Math.round(100 + halfWidth(y) - 5), y)).toBe(true);
    }
    expect(painted(100, 40)).toBe(true); // runs past the fingertip
  });
});
