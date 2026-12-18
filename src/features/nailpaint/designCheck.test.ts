import { describe, expect, it } from "vitest";
import { readDesign, type FlatNail } from "./designReader";
import { DESIGNS, reflectionLeft, roundTrip } from "./designCheck";
import { fitArtwork } from "./fitArtwork";
import { rgbToLab } from "./geometry";

const design = (name: string) => DESIGNS.find((d) => d.name.startsWith(name))!;
const SLOW = 30_000;
/** These check the experimental reader, which is off by default. */
const V2 = { designReaderV2: true };

describe("reading a design off a made-up photo", () => {
  it("keeps a French tip when the photo has no reflection", () => {
    const { score } = roundTrip(design("nude with a white French tip"), { ...V2, glare: false });
    expect(score.regions![1].area).toBeGreaterThan(0.5);
    expect(score.overlap).toBeGreaterThan(0.75);
  }, SLOW);

  it("keeps a thin line running along the nail", () => {
    const { score } = roundTrip(design("white with a black line"), V2);
    expect(score.regions![1].area).toBeGreaterThan(0.6);
    expect(Math.hypot(...score.regions![1].moved)).toBeLessThan(0.05);
  }, SLOW);

  it.each([
    ["nude with a white French tip", "squoval", 3],
    ["green with a red heart", "squoval", 25],
    ["green with a red heart", "almond", 25],
    ["diagonal colour blocks", "squoval", 10],
  ] as const)("takes the window reflection off %s (%s)", (name, outline, most) => {
    expect(reflectionLeft(design(name), { ...V2, outline, tilt: outline === "almond" ? 0.35 : 0 })).toBeLessThan(most);
  }, SLOW);

  it("does not cut into white petals the reflection crosses", () => {
    const { score } = roundTrip(design("blue with white petals"), V2);
    expect(score.regions![1].area).toBeGreaterThan(0.9);
  }, SLOW);

  it.each(["squoval", "almond"] as const)("puts a moon at the cuticle back at full size (%s)", (outline) => {
    const { score } = roundTrip(design("navy with a gold moon"), { ...V2, outline, tilt: outline === "almond" ? 0.35 : 0 });
    expect(score.regions![1].area).toBeGreaterThan(0.9);
    expect(score.overlap).toBeGreaterThan(0.95);
  }, SLOW);

  it("keeps a French tip and diagonal blocks where they were painted", () => {
    expect(roundTrip(design("nude with a white French tip"), V2).score.overlap).toBeGreaterThan(0.95);
    const { score } = roundTrip(design("diagonal colour blocks"), V2);
    expect(score.overlap).toBeGreaterThan(0.95);
    for (const region of score.regions!) expect(Math.hypot(...region.moved)).toBeLessThan(0.02);
  }, SLOW);

  it("never shows the finger beside the nail, even where the design was not read", () => {
    // A design close to skin colour would hide this; bright blue on a pink finger cannot.
    const { texture } = roundTrip({ name: "blue", paint: () => [40, 90, 220] }, { ...V2, grow: 4 });
    const view = fitArtwork(texture, 1.3)!;
    for (let k = 0; k < view.data.length; k += 4) expect(view.data[k + 2] - view.data[k]).toBeGreaterThan(100);
  }, SLOW);

  it.each(["squoval", "almond"] as const)("reads a plain colour as it looks where the light falls on it (%s)", (outline) => {
    const red = rgbToLab(190, 25, 45);
    const { view } = roundTrip(design("plain red"), { ...V2, outline, tilt: outline === "almond" ? 0.35 : 0 });
    const read = rgbToLab(view.data[0], view.data[1], view.data[2]);
    expect(Math.abs(read[0] - red[0])).toBeLessThan(2);
    expect(Math.hypot(read[1], read[2])).toBeGreaterThan(Math.hypot(red[1], red[2]) - 2.5);
  }, SLOW);

  it("still rebuilds a plain nail as one colour", () => {
    const { texture } = roundTrip(design("plain red"), V2);
    expect(texture.data.every((v, i) => v === texture.data[i % 4])).toBe(true);
  }, SLOW);
});

describe("readDesign on a flattened nail", () => {
  const [W, H] = [192, 320];
  const nail = (paint: (x: number, y: number) => number[]): FlatNail => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...paint(x, y), 255], (y * W + x) * 4);
    return { width: W, height: H, data, aspect: 1.6, valid: new Uint8Array(W * H).fill(1) };
  };
  const pink = [232, 178, 168];
  const white = [248, 247, 245];
  /** Pink with a white tip in the first rows and a reflection down one side. */
  const french = (x: number, y: number) => {
    if (y < 50) return white;
    const shine = Math.max(0, Math.min(1, (7 - Math.abs(x - 128)) / 3)) * (y > 80 && y < 260 ? 0.75 : 0);
    return pink.map((v) => v + (252 - v) * shine);
  };
  const at = (texture: { width: number; data: Uint8ClampedArray }, x: number, y: number) => {
    const k = (y * 2 * texture.width + x * 2) * 4;
    return rgbToLab(texture.data[k], texture.data[k + 1], texture.data[k + 2]);
  };
  const gap = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  it("keeps a white tip a sixth of the nail long", () => {
    const read = readDesign(nail((_, y) => (y < 50 ? white : pink)), V2);
    expect(read.kind).toBe("artwork");
  });

  it("keeps a dark stripe a few pixels wide along the nail", () => {
    const read = readDesign(nail((x) => (Math.abs(x - 36) < 6 ? [30, 30, 34] : [244, 242, 238])), V2);
    expect(read.kind).toBe("artwork");
  });

  it("takes a reflection off a French manicure but keeps the tip", () => {
    const read = readDesign(nail(french), V2);
    expect(read.kind).toBe("artwork");
    const t = read.texture;
    expect(gap(at(t, 128, 170), rgbToLab(pink[0], pink[1], pink[2]))).toBeLessThan(6);
    expect(gap(at(t, 128, 20), rgbToLab(white[0], white[1], white[2]))).toBeLessThan(6);
  });

  it("leaves a painted white stripe that runs the whole length", () => {
    const read = readDesign(nail((x, y) => (y < 50 || Math.abs(x - 128) < 6 ? white : pink)), V2);
    expect(read.kind).toBe("artwork");
    expect(gap(at(read.texture, 128, 170), rgbToLab(white[0], white[1], white[2]))).toBeLessThan(6);
  });
});
