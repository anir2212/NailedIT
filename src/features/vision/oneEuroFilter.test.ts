import { describe, it, expect } from "vitest";
import { AngleOneEuroFilter, OneEuroFilter, OneEuroFilter2D, OneEuroFilter3D, wrapAngle } from "./oneEuroFilter";

describe("OneEuroFilter", () => {
  it("returns the first sample unchanged", () => {
    const f = new OneEuroFilter();
    expect(f.filter(5, 0)).toBe(5);
  });

  it("converges to a constant signal", () => {
    const f = new OneEuroFilter({ minCutoff: 1 });
    f.filter(0, 0);
    let v = 0;
    for (let i = 1; i <= 300; i++) v = f.filter(10, i / 60);
    expect(v).toBeCloseTo(10, 3);
  });

  it("reduces jitter on a noisy stationary signal", () => {
    const f = new OneEuroFilter({ minCutoff: 1, beta: 0 });
    const out: number[] = [];
    for (let i = 0; i < 200; i++) out.push(f.filter(i % 2 === 0 ? 1 : -1, i / 60));
    const tail = out.slice(100);
    const spread = Math.max(...tail) - Math.min(...tail);
    expect(spread).toBeLessThan(0.5); // raw spread is 2
  });

  it("lags less on fast motion with a higher beta", () => {
    const slow = new OneEuroFilter({ minCutoff: 1, beta: 0 });
    const fast = new OneEuroFilter({ minCutoff: 1, beta: 1 });
    let s = 0;
    let q = 0;
    for (let i = 0; i <= 30; i++) {
      const t = i / 60;
      s = slow.filter(t * 100, t);
      q = fast.filter(t * 100, t);
    }
    const truth = 50;
    expect(Math.abs(truth - q)).toBeLessThan(Math.abs(truth - s));
  });

  it("survives repeated timestamps and resets", () => {
    const f = new OneEuroFilter();
    f.filter(1, 1);
    expect(Number.isFinite(f.filter(2, 1))).toBe(true);
    f.reset();
    expect(f.value).toBeNull();
    expect(f.filter(7, 2)).toBe(7);
  });
});

describe("AngleOneEuroFilter", () => {
  it("does not swing through zero when crossing ±PI", () => {
    const f = new AngleOneEuroFilter({ minCutoff: 1 });
    f.filter(Math.PI - 0.05, 0);
    const v = f.filter(-Math.PI + 0.05, 1 / 60);
    // Should stay near ±PI, not jump towards 0.
    expect(Math.abs(Math.abs(v) - Math.PI)).toBeLessThan(0.1);
  });

  it("wrapAngle wraps to (-PI, PI]", () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI / 2 - 2 * Math.PI)).toBeCloseTo(-Math.PI / 2);
  });
});

describe("point filters", () => {
  it("filters 2D and 3D points per component", () => {
    const f2 = new OneEuroFilter2D();
    const f3 = new OneEuroFilter3D();
    expect(f2.filter({ x: 1, y: 2 }, 0)).toEqual({ x: 1, y: 2 });
    expect(f3.filter({ x: 1, y: 2, z: 3 }, 0)).toEqual({ x: 1, y: 2, z: 3 });
    const p = f2.filter({ x: 11, y: 2 }, 1 / 60);
    expect(p.x).toBeGreaterThan(1);
    expect(p.x).toBeLessThan(11);
    expect(p.y).toBe(2);
  });
});
