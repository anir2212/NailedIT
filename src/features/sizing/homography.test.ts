import { describe, expect, it } from "vitest";
import {
  applyHomography,
  cardToMmHomography,
  checkCardQuad,
  computeHomography,
  mmDistance,
  orderCorners,
  CARD_W_MM,
  CARD_H_MM,
  type Pt,
} from "./homography";

const card: Pt[] = [
  { x: 0, y: 0 },
  { x: CARD_W_MM, y: 0 },
  { x: CARD_W_MM, y: CARD_H_MM },
  { x: 0, y: CARD_H_MM },
];
// A known perspective-distorted quad in pixels (TL,TR,BR,BL).
const quad: Pt[] = [
  { x: 412, y: 310 },
  { x: 1190, y: 352 },
  { x: 1262, y: 905 },
  { x: 371, y: 830 },
];

describe("homography", () => {
  it("round-trips corners and interior points with < 0.01 mm error", () => {
    const H = computeHomography(quad, card);
    quad.forEach((p, i) => {
      const m = applyHomography(H, p);
      expect(Math.hypot(m.x - card[i].x, m.y - card[i].y)).toBeLessThan(0.01);
    });
    const inv = computeHomography(card, quad);
    const mid = applyHomography(inv, { x: 40, y: 20 });
    const back = applyHomography(H, mid);
    expect(Math.hypot(back.x - 40, back.y - 20)).toBeLessThan(0.01);
  });

  it("orders shuffled corners into TL,TR,BR,BL", () => {
    const shuffled = [quad[2], quad[0], quad[3], quad[1]];
    expect(orderCorners(shuffled)).toEqual(quad);
  });

  it("orders a rotated card consistently", () => {
    const rot = [
      { x: 100, y: 0 },
      { x: 200, y: 100 },
      { x: 100, y: 200 },
      { x: 0, y: 100 },
    ];
    const o = orderCorners([rot[3], rot[1], rot[0], rot[2]]);
    expect(o[0]).toEqual(rot[0]); // smallest x+y among ties resolves to first in cycle
    expect(o.length).toBe(4);
  });

  it("measures mm between tapped points, any corner order, portrait or landscape", () => {
    const H = cardToMmHomography([quad[3], quad[1], quad[0], quad[2]]);
    const a = applyHomography(computeHomography(card, quad), { x: 10, y: 10 });
    const b = applyHomography(computeHomography(card, quad), { x: 20, y: 10 });
    expect(mmDistance(H, a, b)).toBeCloseTo(10, 2);

    // Portrait: swap the card axes.
    const portrait = computeHomography(
      [
        { x: 0, y: 0 },
        { x: 53.98 * 10, y: 0 },
        { x: 53.98 * 10, y: 85.6 * 10 },
        { x: 0, y: 85.6 * 10 },
      ],
      card,
    );
    expect(portrait).toHaveLength(9);
    const Hp = cardToMmHomography([
      { x: 0, y: 0 },
      { x: 539.8, y: 0 },
      { x: 539.8, y: 856 },
      { x: 0, y: 856 },
    ]);
    expect(mmDistance(Hp, { x: 0, y: 0 }, { x: 0, y: 856 })).toBeCloseTo(85.6, 2);
  });

  it("sanity-checks the quad", () => {
    expect(checkCardQuad(quad).ok).toBe(true);
    const bowtie = [quad[0], quad[2], quad[1], quad[3]];
    expect(checkCardQuad(bowtie).ok).toBe(false);
    const square = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    expect(checkCardQuad(square).ok).toBe(false);
  });
});
