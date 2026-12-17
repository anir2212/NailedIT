import { describe, expect, it } from "vitest";
import { runsAlong, secondHand } from "./findNails";
import type { NailFit } from "./nailSurface";

const upright: NailFit = { cuticle: { x: 0, y: 100 }, u: { x: 0, y: -1 }, length: 100, left: -30, right: 30, roll: 0, rows: [] };
const pointing = (x: number, y: number) => ({ joint: { x: 0, y: 0 }, tip: { x, y } });

describe("two hands in one design photo", () => {
  it("rejects a detected hand lying across the nails it claims", () => {
    const fits = [upright, upright, upright];
    expect(runsAlong(fits, [pointing(1, -9), pointing(-1, -9), pointing(0, -9)])).toBe(true);
    expect(runsAlong(fits, [pointing(9, 1), pointing(9, -1), pointing(0, -9)])).toBe(false);
  });
  it("does not judge by nails too round to have a direction", () => {
    const round = { ...upright, length: 62 };
    expect(runsAlong([round, round], [pointing(9, 0), pointing(9, 0)])).toBe(true);
  });
  it("takes the other hand from a view the first hand was not best in", () => {
    const first = ["a", "b", "c", "d", null, null, null, null];
    const again = ["e", "f", "g", "h", null, null, null, null];
    const other = [null, null, null, "x", "p", "q", "r", null];
    expect(secondHand(first, [again, other])).toEqual([null, null, null, null, "p", "q", "r", null]);
    expect(secondHand(first, [again])).toEqual(first.map(() => null));
  });
});
