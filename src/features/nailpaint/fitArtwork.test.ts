import { describe, expect, it } from "vitest";
import { columnToFront, fitArtwork } from "./fitArtwork";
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
    const seen = box(fitArtwork(design(dot(0.5, 1, 0.25)), 1.2)!, isRed);
    expect(seen.width).toBeLessThanOrEqual(0.52);
    expect(seen.width / seen.height).toBeGreaterThan(0.9);
    expect(seen.width / seen.height).toBeLessThan(1.15);
  });

  it("keeps a motif that nearly fills the nail close to round", () => {
    const seen = box(fitArtwork(design(dot(0.5, 1, 0.36)), 1.2)!, isRed);
    expect(seen.width / seen.height).toBeLessThan(1.25);
  });

  it("never breaks or repeats a line that wanders across the nail", () => {
    const line: Paint = (x, y) => (Math.abs(y - 0.8 - 0.3 * Math.sin(x * 6)) < 0.05 ? red : white);
    const view = fitArtwork(design(line), 1.2)!;
    for (let x = 4; x < view.width - 4; x += 7) {
      let runs = 0;
      for (let y = 1; y < view.height; y++) {
        const on = (row: number) => isRed(view.data[(row * view.width + x) * 4], view.data[(row * view.width + x) * 4 + 1]);
        if (on(y) && !on(y - 1)) runs++;
      }
      expect(runs).toBe(1);
    }
  });

  it("keeps the whole design: motifs at both ends are still there", () => {
    const view = fitArtwork(design((x, y) => (Math.hypot(x - 0.5, y - 0.3) < 0.15 || Math.hypot(x - 0.5, y - 1.7) < 0.15 ? red : white)), 1.2)!;
    expect(box(view, isRed).height).toBeGreaterThan(0.85);
  });

  it("keeps a French tip reaching both sides", () => {
    const view = fitArtwork(design((_, y) => (y < 0.4 ? red : white)), 1.2)!;
    expect(box(view, isRed).width).toBeGreaterThan(0.97);
    expect(box(view, isRed).height).toBeGreaterThan(0.15);
    expect(box(view, isRed).height).toBeLessThan(0.36);
  });

  // Only the experimental reader (designReaderV2) records `unread`, which turns this placement on.
  it("puts what was read back where it came from, instead of stretching it over the part that was not", () => {
    // Read from 10% to 90% across and from 10% (cuticle) to 95% (tip) along; the nail is 1.7 widths long.
    const front = (column: number) => columnToFront(column);
    const toColumn = (x: number) => (Math.asin((x * 2 - 1) * Math.sin(HALF_ARC)) / HALF_ARC + 1) / 2;
    const [from, to] = [toColumn(0.1), toColumn(0.9)];
    const [width, height] = [192, 320];
    const data = new Uint8ClampedArray(width * height * 4);
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const x = front(from + ((i + 0.5) / width) * (to - from));
        const s = 0.95 - ((j + 0.5) / height) * 0.85;
        // A line along the nail near one side, and a band across it near the cuticle.
        data.set([...(Math.abs(x - 0.2) < 0.02 || (s > 0.2 && s < 0.3) ? red : white), 255], (j * width + i) * 4);
      }
    const rows = (v: number) => new Float32Array(160).fill(v);
    const view = fitArtwork({
      width, height, data, aspect: 1.5,
      seen: { left: rows(from), right: rows(to), from: rows(from), to: rows(to), aspect: 1.7 * 0.85, unread: { cuticle: 0.1, tip: 0.05 } },
    }, 1.7)!;
    const redAt = (x: number, s: number) => {
      const k = (Math.round((1 - s) * (view.height - 1)) * view.width + Math.round(x * (view.width - 1))) * 4;
      return isRed(view.data[k], view.data[k + 1]);
    };
    // The line, half way along: exactly where it was painted.
    const across = Array.from({ length: view.width }, (_, x) => x).filter((x) => redAt(x / (view.width - 1), 0.6));
    expect(Math.abs((across[0] + across[across.length - 1]) / 2 / view.width - 0.2)).toBeLessThan(0.015);
    // The band, at the side away from the line: 0.2 to 0.3 of the way from the cuticle.
    const along = Array.from({ length: 100 }, (_, i) => i / 100).filter((s) => redAt(0.7, s));
    expect(along[0]).toBeGreaterThan(0.17);
    expect(along[0]).toBeLessThan(0.23);
    expect(along[along.length - 1]).toBeGreaterThan(0.27);
    expect(along[along.length - 1]).toBeLessThan(0.33);
  });

  it("drops a bit of finger caught at the edge but keeps a real dot there", () => {
    const spot = (colour: [number, number, number]): Paint => (x, y) => (Math.hypot(x - 0.03, y - 1.6) < 0.06 ? colour : white);
    const brown: [number, number, number] = [170, 95, 75];
    const withSkin = (paint: Paint) => {
      const made = design(paint);
      return { ...made, seen: { ...made.seen!, skin: [64, 22, 20] } };
    };
    const dark = (r: number, g: number) => g < 150;
    expect(box(fitArtwork(withSkin(spot(brown)), 1.2)!, dark).width).toBeLessThanOrEqual(0);
    expect(box(fitArtwork(withSkin(spot([20, 60, 200])), 1.2)!, dark).width).toBeGreaterThan(0.02);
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
