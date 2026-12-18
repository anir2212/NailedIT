import { describe, expect, it } from "vitest";
import { readDesign, type FlatNail } from "./designReader";
import { dropRepeats } from "./findNails";
import { hash2, rgbToLab } from "./geometry";
import { readLook, surfaceAngles } from "./handPhoto";
import { HALF_ARC, toPhoto, columnToX, type NailFit } from "./nailSurface";
import { wearDesign } from "./nailTryOn";

/** The experimental reader, which is off by default. */
const V2 = { designReaderV2: true };

const W = 192;
const H = 320;
const nail = (paint: (x: number, y: number) => number[]): FlatNail => {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...paint(x, y), 255], (y * W + x) * 4);
  return { width: W, height: H, data, aspect: 1.6, valid: new Uint8Array(W * H).fill(1) };
};

describe("readDesign", () => {
  it("measures one colour under uneven light", () => {
    const read = readDesign(nail((x) => [160, 25, 40].map((v) => v * (1 - 0.25 * ((x - 96) / 96) ** 2))));
    expect(read.kind).toBe("plain");
    expect(read.texture.data[0]).toBeGreaterThan(130);
    expect(read.texture.glitter).toBeUndefined();
  });

  // The experimental reader (designReaderV2) only.
  it("reads one colour as it is where it faces the light, not as the average of its shaded sides", () => {
    // Light falls off towards the sides as it does on a curved nail: in light, not in the picture's numbers.
    const toLight = (v: number) => (v / 255) ** 2.2;
    const red = [190, 25, 45];
    const read = readDesign(nail((x) => {
      const light = 0.5 + 0.5 * Math.cos(((x + 0.5) / W - 0.5) * 2.4);
      return red.map((v) => 255 * (toLight(v) * light) ** (1 / 2.2));
    }), V2);
    expect(read.kind).toBe("plain");
    const [got, want] = [rgbToLab(read.texture.data[0], read.texture.data[1], read.texture.data[2]), rgbToLab(red[0], red[1], red[2])];
    expect(Math.abs(got[0] - want[0])).toBeLessThan(1.2);
  });

  // The experimental reader (designReaderV2) only.
  it("evens out shade, but leaves a colour that is painted to fade across the nail", () => {
    const yellow = [250, 215, 30];
    const read = readDesign(nail((x, y) => (y < 160 ? [40 + x, 30 + x * 0.9, 60 + x * 0.9] : yellow)), V2);
    expect(read.kind).toBe("artwork");
    const t = read.texture;
    const at = (x: number, y: number) => {
      const k = (y * 2 * t.width + x * 2) * 4;
      return rgbToLab(t.data[k], t.data[k + 1], t.data[k + 2]);
    };
    const gap = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    for (const x of [12, 60, 120, 180]) expect(gap(at(x, 240), rgbToLab(yellow[0], yellow[1], yellow[2]))).toBeLessThan(4);
    // The dark end of the fade stays dark.
    expect(at(12, 80)[0]).toBeLessThan(rgbToLab(52, 41, 71)[0] + 5);
  });

  it("finds scattered flecks in plain polish", () => {
    const read = readDesign(nail((x, y) => {
      const [cx, cy] = [Math.floor(x / 16), Math.floor(y / 16)];
      const fleck = hash2(cx, cy) > 0.6 && Math.hypot((x % 16) - 8, (y % 16) - 8) < 2.5;
      return fleck ? [250, 170, 180] : [130, 5, 25];
    }));
    expect(read.kind).toBe("plain");
    expect(read.texture.glitter!.density).toBeGreaterThan(20);
    expect(read.texture.glitter!.colour[1]).toBeGreaterThan(100);
  });

  it.each([
    ["thin dark veins on white", (x: number, y: number) => (Math.abs(x - 60 - 30 * Math.sin(y / 40)) < 3 ? [60, 60, 70] : [240, 238, 236])],
    ["a small star on navy", (x: number, y: number) => (Math.hypot(x - 90, y - 200) < 20 ? [230, 190, 90] : [25, 28, 45])],
    ["white petals on blue", (x: number, y: number) => (Math.cos(5 * Math.atan2(y - 160, x - 96)) > 0.2 && Math.hypot(x - 96, y - 160) < 80 ? [245, 248, 250] : [60, 130, 190])],
    ["a white tip on pink", (_: number, y: number) => (y < 70 ? [250, 250, 250] : [230, 170, 170])],
  ])("keeps %s", (_, paint) => {
    const read = readDesign(nail(paint));
    expect(read.kind).toBe("artwork");
    // Nothing is lost: every part is still close to what was painted.
    let worst = 0;
    for (let y = 10; y < H - 10; y += 7)
      for (let x = 10; x < W - 10; x += 7) {
        const want = paint(x, y);
        if ([[6, 0], [-6, 0], [0, 6], [0, -6]].some(([dx, dy]) => paint(x + dx, y + dy).join() !== want.join())) continue;
        const k = (y * 2 * W * 2 + x * 2) * 4;
        worst = Math.max(worst, ...want.map((v, c) => Math.abs(v - read.texture.data[k + c])));
      }
    expect(worst).toBeLessThan(30);
  });
});

const fitAt = (x: number, y: number, angle: number): NailFit => ({
  cuticle: { x, y }, u: { x: Math.cos(angle), y: Math.sin(angle) }, length: 80, left: -30, right: 30,
  rows: Array.from({ length: 64 }, () => ({ left: -30, right: 30 })), roll: 0,
});

describe("readLook", () => {
  const fits = [fitAt(100, 160, -Math.PI / 2), fitAt(250, 160, -1.1), fitAt(400, 220, -0.3)];
  const photo = (spot: number | null, soft = 0.6) => {
    const size = 520;
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        let v = 120 + 80 / (1 + Math.exp(-(x - 330) / (soft * 0.6)));
        if (spot !== null) {
          const p = toPhoto(fits[0], columnToX(spot, fits[0]), 40);
          if (Math.abs(x - p.x) < 3 && Math.abs(y - p.y) < 12) v = 240;
        }
        data.set([v, v * 0.8, v * 0.7], (y * size + x) * 4);
      }
    return { width: size, height: size, data };
  };

  it("puts the new highlight where the nail's own reflection was", () => {
    const [first] = readLook(photo(0.7), fits);
    expect(Math.abs(first.around - surfaceAngles(0.7, 0.5, fits[0]).around)).toBeLessThan(0.12);
  });

  it("gives each finger its own highlight from one shared light", () => {
    const looks = readLook(photo(0.8), fits);
    expect(new Set(looks.map((l) => l.around.toFixed(2))).size).toBe(3);
    for (const l of looks) {
      expect(l.from).toEqual(looks[0].from);
      expect(Math.abs(l.around)).toBeLessThan(HALF_ARC);
    }
  });

  it("sees that a soft photo is softer than a sharp one", () => {
    const blur = (soft: number) => readLook(photo(null, soft), fits)[1].blur;
    expect(blur(3)).toBeGreaterThan(blur(0.6) + 1);
  });

  it("softens the nail to match the photo", () => {
    const base = photo(null);
    const steepest = (blur: number) => {
      const out = { ...base, data: base.data.slice() };
      const mask = { x0: 60, y0: 70, w: 80, h: 100, data: new Float32Array(8000).fill(1) };
      const design = readDesign(nail(() => [20, 20, 60])).texture;
      wearDesign(base, out, mask, fits[0], design, { mode: "painted", shape: "almond", length: "short", shading: 0, look: { around: 2, along: 2, from: { x: 0, y: 0 }, hardness: 0.5, spare: 0, blur, grain: 0 } });
      const row = Array.from({ length: 60 }, (_, i) => out.data[(120 * 520 + 40 + i) * 4]);
      return Math.max(...row.slice(1).map((v, i) => Math.abs(v - row[i])));
    };
    expect(steepest(3)).toBeLessThan(steepest(0.5) * 0.6);
  });
});

it("keeps the surer of two finds of the same nail", () => {
  const found = (x0: number, score: number) => ({ mask: { x0, y0: 0, w: 50, h: 50, data: new Float32Array(2500) }, fit: fitAt(0, 0, 0), finger: null, score });
  expect(dropRepeats([found(0, 0.6), found(3, 0.9), found(100, 0.5)]).map((n) => n.score)).toEqual([0.9, 0.5]);
});
