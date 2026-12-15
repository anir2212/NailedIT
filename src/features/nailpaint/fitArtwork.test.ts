import { describe, expect, it } from "vitest";
import { fitArtwork } from "./fitArtwork";
import { HALF_ARC, straighten, fitNail, type NailMask } from "./nailSurface";
import type { DesignTexture } from "./nailTryOn";

type Paint = (x: number, y: number) => [number, number, number];
const ASPECT = 2;

/** A design given by what it looks like from the front: x 0..1 across, y 0..2 from the tip. */
function design(paint: Paint, extra: Partial<DesignTexture> = {}): DesignTexture {
  const [width, height] = [384, 640];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const x = (Math.sin((((i + 0.5) / width) * 2 - 1) * HALF_ARC) / Math.sin(HALF_ARC) + 1) / 2;
      data.set([...paint(x, ((j + 0.5) / height) * ASPECT), 255], (j * width + i) * 4);
    }
  const rows = (v: number) => new Float32Array(320).fill(v);
  return { width, height, data, aspect: 1.7, seen: { left: rows(0), right: rows(1), from: rows(0), to: rows(1), aspect: ASPECT }, ...extra };
}

/** Box around everything that looks like `is`, in nail widths. */
function box(view: { width: number; height: number; data: Uint8ClampedArray }, is: (r: number, g: number, b: number) => boolean) {
  let [x0, x1, y0, y1] = [Infinity, -1, Infinity, -1];
  for (let y = 0; y < view.height; y++)
    for (let x = 0; x < view.width; x++) {
      const k = (y * view.width + x) * 4;
      if (!is(view.data[k], view.data[k + 1], view.data[k + 2])) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  return { width: (x1 - x0 + 1) / view.width, height: (y1 - y0 + 1) / view.width, middle: (x0 + x1 + 1) / 2 / view.width };
}
const white: [number, number, number] = [245, 245, 245];
const red: [number, number, number] = [200, 20, 30];
const isRed = (r: number, g: number) => r > 150 && g < 100;
const dot = (cx: number, cy: number, r: number): Paint => (x, y) => (Math.hypot(x - cx, y - cy) < r ? red : white);

describe("fitArtwork", () => {
  it("shrinks a round motif evenly, so it stays round", () => {
    const seen = box(fitArtwork(design(dot(0.5, 1, 0.4)), 1.2)!, isRed);
    expect(seen.width).toBeCloseTo(0.8 * 0.6, 1);
    expect(seen.width / seen.height).toBeGreaterThan(0.94);
    expect(seen.width / seen.height).toBeLessThan(1.06);
  });

  it("keeps the whole design: motifs at both ends are still there", () => {
    const view = fitArtwork(design((x, y) => (Math.hypot(x - 0.5, y - 0.3) < 0.15 || Math.hypot(x - 0.5, y - 1.7) < 0.15 ? red : white)), 1.2)!;
    expect(box(view, isRed).height).toBeCloseTo((1.4 + 0.3) * 0.6, 1);
  });

  it("keeps a French tip reaching both sides", () => {
    const view = fitArtwork(design((_, y) => (y < 0.4 ? red : white)), 1.2)!;
    expect(box(view, isRed).width).toBeGreaterThan(0.97);
    expect(box(view, isRed).height).toBeCloseTo(0.24, 1);
  });

  it("moves the picture of a turned nail back to the middle", () => {
    const paint = dot(0.25, 1, 0.15);
    expect(box(fitArtwork(design(paint, { turned: true }), 1.7)!, isRed).middle).toBeCloseTo(0.5, 1);
    expect(box(fitArtwork(design(paint), 1.7)!, isRed).middle).toBeLessThan(0.4);
  });

  it("is not fooled by shading towards one side", () => {
    const shaded: Paint = (x, y) => dot(0.5, 1, 0.25)(x, y).map((v) => v * (1 - 0.35 * Math.max(0, 0.4 - x) / 0.4)) as [number, number, number];
    const seen = box(fitArtwork(design(shaded), 1.2)!, isRed);
    expect(seen.width).toBeCloseTo(0.5 * 0.6, 1);
  });

  it("carries an all-over pattern on past its old sides without stretching it", () => {
    // Stripes 0.2 wide have no background: they stay in proportion and fill the nail.
    const colours: [number, number, number][] = [red, [20, 120, 130], [240, 190, 40], [30, 30, 30], [120, 60, 160]];
    const view = fitArtwork(design((x) => colours[Math.min(4, Math.floor(x * 5))]), 1.2)!;
    expect(box(view, (r, g, b) => r > 220 && g > 150 && b < 90).width).toBeCloseTo(0.2 * 0.6, 1);
  });

  it("drops a bit of finger caught at the edge but keeps a real dot there", () => {
    const spot = (colour: [number, number, number]): Paint => (x, y) => (Math.hypot(x - 0.03, y - 1.6) < 0.06 ? colour : white);
    const brown: [number, number, number] = [170, 95, 75];
    const withSkin = (paint: Paint) => {
      const made = design(paint);
      return { ...made, seen: { ...made.seen!, skin: [70, 18, 18] } };
    };
    const dark = (r: number, g: number) => g < 150;
    expect(box(fitArtwork(withSkin(spot(brown)), 1.2)!, dark).width).toBeLessThanOrEqual(0);
    expect(box(fitArtwork(withSkin(spot([20, 60, 200])), 1.2)!, dark).width).toBeGreaterThan(0.02);
  });

  it("leaves nails long enough already alone", () => {
    expect(fitArtwork(design(dot(0.5, 1, 0.3)), 2)).toBeNull();
  });
});

describe("straighten", () => {
  it("finds the middle line of a nail read at a slant", () => {
    const [w, h] = [160, 160];
    const turn = 0.35;
    const data = Float32Array.from({ length: w * h }, (_, k) => {
      const [dx, dy] = [(k % w) - 80, Math.floor(k / w) - 80];
      const along = dx * Math.cos(turn) + dy * Math.sin(turn);
      const across = -dx * Math.sin(turn) + dy * Math.cos(turn);
      return Math.abs(along) < 60 && Math.abs(across) < 34 ? 1 : 0;
    });
    const mask: NailMask = { x0: 0, y0: 0, w, h, data };
    const slanted = fitNail(mask, null, { x: 1, y: 0 })!;
    const straight = straighten(mask, slanted);
    expect(Math.atan2(straight.u.y, straight.u.x)).toBeCloseTo(turn, 1);
    expect(straight.length / (straight.right - straight.left)).toBeGreaterThan(1.6);
  });
});
