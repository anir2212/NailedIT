import { describe, expect, it } from "vitest";
import { wearDesign } from "./nailTryOn";
import { fitNail } from "./nailSurface";
import { readDesign, type FlatNail } from "./designReader";
import { readLook, readMirror, readNoise } from "./handPhoto";
import type { NailFit } from "./nailSurface";

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

describe("a reflection with a coloured glow", () => {
  it("is taken off plain polish completely", () => {
    const [width, height] = [192, 320];
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const r = Math.hypot((x - 85) / 14, (y - 140) / 45);
        const glow = clamp01((1.9 - r) / 1.1);
        const core = clamp01((1 - r) / 0.5);
        const colour = [115, 0, 30].map((v, c) => {
          const purple = v + ([110, 20, 170][c] - v) * glow;
          return purple + ([220, 215, 255][c] - purple) * core;
        });
        data.set([...colour, 255], (y * width + x) * 4);
      }
    const flat: FlatNail = { width, height, data, aspect: 1.6, valid: new Uint8Array(width * height).fill(1) };
    expect(readDesign(flat).kind).toBe("plain");
  });
});

describe("readMirror", () => {
  const fit: NailFit = {
    cuticle: { x: 100, y: 150 }, u: { x: 0, y: -1 }, length: 100, left: -35, right: 35, roll: 0,
    rows: Array.from({ length: 65 }, () => ({ left: -35, right: 35 })),
  };
  const photo = (bright: (x: number, y: number) => boolean, light = 252) => {
    const data = new Uint8ClampedArray(200 * 200 * 4);
    for (let k = 0; k < 200 * 200; k++) data.set(bright(k % 200, (k / 200) | 0) ? [light, light, light, 255] : [190, 150, 140, 255], k * 4);
    return { width: 200, height: 200, data };
  };
  it("finds a lamp's reflection where it is", () => {
    const mirror = readMirror(photo((x, y) => Math.abs(x - 88) < 5 && Math.abs(y - 100) < 14), fit)!;
    const at = (x: number, y: number) => mirror.data[(y - mirror.y0) * mirror.w + x - mirror.x0];
    expect(at(88, 100)).toBeGreaterThan(0.8);
    expect(at(115, 100)).toBe(0);
  });
  it("ignores a pale free edge", () => {
    expect(readMirror(photo((_, y) => y < 72), fit)).toBeUndefined();
  });
  it("ignores a nail without one", () => {
    expect(readMirror(photo(() => false), fit)).toBeUndefined();
  });
});

describe("realistic look", () => {
  const [w, h] = [240, 240];
  const mask = { x0: 90, y0: 70, w: 60, h: 100, data: new Float32Array(6000).fill(1) };
  const fit = fitNail(mask)!;
  /** A grey wall of a given brightness and grain behind skin. */
  const scene = (wall: number, grain: number) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let k = 0; k < w * h; k++) {
      const x = k % w;
      const n = grain * (Math.sin(k * 12.9898) * 43758.5453 % 1);
      data.set(x > 60 && x < 180 ? [150 + n, 110 + n, 95 + n, 255] : [wall + n, wall + n, wall + n, 255], k * 4);
    }
    return { width: w, height: h, data };
  };
  const white = { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(250), aspect: 1.3 };
  const middleAfter = (photo: ReturnType<typeof scene>) => {
    const out = { ...photo, data: photo.data.slice() };
    wearDesign(photo, out, mask, fit, white, { mode: "painted", shape: "design", length: "short", shading: 0, look: readLook(photo, [fit])[0], finish: "real" });
    return out.data;
  };

  it("keeps white paint from outshining a dim room", () => {
    const at = (100 * w + 105) * 4;
    expect(middleAfter(scene(200, 0))[at]).toBeLessThan(215);
    expect(middleAfter(scene(250, 0))[at]).toBeGreaterThan(220);
  });

  it("gives the paint the photo's grain", () => {
    expect(readNoise(scene(200, 0), fit).strength).toBeLessThan(0.5);
    const spread = (data: Uint8ClampedArray) => {
      const row = Array.from({ length: 30 }, (_, i) => data[(140 * w + 105 + i) * 4]);
      return row.slice(1).reduce((sum, v, i) => sum + Math.abs(v - row[i]), 0);
    };
    expect(spread(middleAfter(scene(200, 12)))).toBeGreaterThan(4 * spread(middleAfter(scene(200, 0))) + 10);
  });

  it("lets a clear base show the wearer's skin, but not paint", () => {
    const photo = scene(200, 0);
    const look = readLook(photo, [fit])[0];
    const middle = (colour: number[], wearer: [number, number, number]) => {
      const design = { width: 4, height: 4, data: new Uint8ClampedArray(Array.from({ length: 16 }, () => [...colour, 255]).flat()), aspect: 1.3, skin: [160, 110, 90] as [number, number, number] };
      const out = { ...photo, data: photo.data.slice() };
      wearDesign(photo, out, mask, fit, design, { mode: "painted", shape: "design", length: "short", shading: 0, look: { ...look, skin: wearer }, finish: "real" });
      return out.data[(130 * w + 120) * 4 + 1];
    };
    const [light, dark]: [number, number, number][] = [[235, 190, 170], [160, 110, 90]];
    expect(middle([165, 118, 100], light)).toBeGreaterThan(middle([165, 118, 100], dark) + 25);
    expect(Math.abs(middle([30, 60, 150], light) - middle([30, 60, 150], dark))).toBeLessThan(2);
  });

  it("leaves everything away from the nail exactly as it was", () => {
    const photo = scene(200, 12);
    const after = middleAfter(photo);
    let changed = 0;
    for (let k = 0; k < w * h; k++) {
      const [x, y] = [k % w, Math.floor(k / w)];
      if (x > 80 && x < 160 && y > 60 && y < 180) continue;
      if (after[k * 4] !== photo.data[k * 4]) changed++;
    }
    expect(changed).toBe(0);
  });
});
