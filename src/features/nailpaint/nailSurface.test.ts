import { describe, expect, it } from "vitest";
import { dropImpostors } from "./findNails";
import { readDesign } from "./designReader";
import { columnToX, estimateRoll, fitNail, toLocal, toPhoto, turnAround, xToColumn, type NailMask } from "./nailSurface";
import { matchFingers, nameFingers, pressOnOutline, readForm, filedWidth, smoothOutline, turnTexture, unrollDesign, wearDesign, type WearOptions } from "./nailTryOn";

/** A filled ellipse `w` across and `l` long, pointing along `angle` (0 = right). */
function ellipse(cx: number, cy: number, w: number, l: number, angle: number): NailMask {
  const size = Math.ceil(Math.max(w, l)) + 6;
  const x0 = Math.round(cx - size / 2);
  const y0 = Math.round(cy - size / 2);
  const data = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = x + x0 - cx;
      const dy = y + y0 - cy;
      const along = dx * Math.cos(angle) + dy * Math.sin(angle);
      const across = -dx * Math.sin(angle) + dy * Math.cos(angle);
      if ((along / (l / 2)) ** 2 + (across / (w / 2)) ** 2 <= 1) data[y * size + x] = 1;
    }
  return { x0, y0, w: size, h: size, data };
}
const along = (cx: number, cy: number, angle: number, reach = 60) => ({
  joint: { x: cx - Math.cos(angle) * reach, y: cy - Math.sin(angle) * reach },
  tip: { x: cx + Math.cos(angle) * 10, y: cy + Math.sin(angle) * 10 },
});

describe("dropImpostors", () => {
  const nail = (finger: "Thumb" | "Index" | "Middle" | null, w: number, l: number) => {
    const mask = ellipse(400, 400, w, l, -Math.PI / 2);
    return { mask, fit: fitNail(mask, along(400, 400, -Math.PI / 2))!, finger, score: 0.9 };
  };
  const hand = [nail("Thumb", 60, 70), nail("Index", 45, 55), nail("Middle", 50, 60)];

  it("drops a huge unnamed find but keeps an unnamed nail of normal size", () => {
    const missed = nail(null, 48, 56);
    expect(dropImpostors([...hand, missed, nail(null, 180, 480)])).toEqual([...hand, missed]);
  });

  it("keeps everything when hand tracking found too little to judge by", () => {
    const few = [hand[0], nail(null, 180, 480)];
    expect(dropImpostors(few)).toEqual(few);
  });
});

describe("drawn artwork", () => {
  it("turns end for end without mirroring", () => {
    const data = new Uint8ClampedArray(2 * 2 * 4).map((_, i) => i);
    const turned = turnTexture({ width: 2, height: 2, data, aspect: 1 });
    expect([...turned.data]).toEqual([12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3]);
  });

  it.each([60, 110])("keeps a drawn circle round on a nail %s long", (long) => {
    const size = 200;
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) if (Math.hypot(x - 99.5, y - 99.5) < 40) data.set([0, 0, 0], (y * size + x) * 4);
    const photo = { width: 200, height: 200, data: new Uint8ClampedArray(200 * 200 * 4).fill(190) };
    const out = { ...photo, data: photo.data.slice() };
    const mask = ellipse(100, 100, 70, long, -Math.PI / 2);
    const fit = { ...fitNail(mask, along(100, 100, -Math.PI / 2))!, roll: 0 };
    wearDesign(photo, out, mask, fit, { width: size, height: size, data, aspect: 1, drawn: true }, { mode: "painted", shape: "almond", length: "short", shading: 0 });
    const dark = (x: number, y: number) => out.data[(y * 200 + x) * 4 + 2] < 215 && Math.hypot(x - 100, y - 100) < 30 && out.data[(y * 200 + x) * 4] < 200;
    let across = 0;
    let down = 0;
    for (let i = 70; i < 130; i++) {
      if (dark(i, 100)) across++;
      if (dark(100, i)) down++;
    }
    expect(down).toBeGreaterThan(15);
    // The nail curves away sideways, so the circle looks slightly wider face-on.
    expect(across / down).toBeGreaterThan(0.85);
    expect(across / down).toBeLessThan(1.35);
  });
});

describe("nail shapes", () => {
  const W = 260;
  /** A design nail 60 wide and 110 long that tapers over its last 40% to `tip` of its width. */
  const tapered = (tip: number) => {
    const rows = Array.from({ length: 64 }, (_, i) => {
      const w = 30 * (1 - (1 - tip) * Math.max(0, (i / 63 - 0.6) / 0.4));
      return { left: -w, right: w };
    });
    return { cuticle: { x: 130, y: 170 }, u: { x: 0, y: -1 }, length: 110, left: -30, right: 30, rows, roll: 0 };
  };
  const blank = () => {
    const data = new Uint8ClampedArray(W * W * 4);
    for (let i = 0; i < W * W; i++) data.set([210, 165, 140, 255], i * 4);
    return { width: W, height: W, data };
  };
  const flat = (form: ReturnType<typeof readForm>) => ({
    width: 2, height: 2, data: new Uint8ClampedArray(16).map((_, i) => (i % 4 === 2 ? 200 : i % 4 === 3 ? 255 : 10)), aspect: 1.7, form,
  });
  const look = { around: 2, along: 2, from: { x: 0, y: 0 }, hardness: 0.5, blur: 0.5, grain: 0 };
  const mask = ellipse(130, 150, 50, 60, -Math.PI / 2);
  const fit = { ...fitNail(mask, along(130, 150, -Math.PI / 2))!, roll: 0 };
  const draw = (tip: number, mode: "painted" | "press-on", spare: number) => {
    const photo = blank();
    const out = { ...photo, data: photo.data.slice() };
    wearDesign(photo, out, mask, fit, flat(readForm([tapered(tip)])), { mode, shape: "design", length: "short", shading: 0, look: { ...look, spare } });
    const widthAt = (y: number) => Array.from({ length: W }, (_, x) => out.data[(y * W + x) * 4 + 2] > out.data[(y * W + x) * 4] + 40).filter(Boolean).length;
    return { out, widthAt, top: Array.from({ length: W }, (_, y) => y).find((y) => widthAt(y) > 0)! };
  };

  it("gives a press-on the design's own tip and length", () => {
    const pointed = draw(0.2, "press-on", 0);
    const square = draw(1, "press-on", 0);
    expect(pointed.top).toBeLessThan(115);
    expect(square.widthAt(square.top + 8)).toBeGreaterThan(pointed.widthAt(pointed.top + 8) * 1.8);
  });

  it("never paints past a short nail", () => {
    const plain = draw(0.2, "painted", 0);
    for (let y = 0; y < W; y++)
      for (let x = 0; x < W; x++) {
        const p = toLocal(fit, { x, y });
        if (Math.hypot(p.x / 25, (p.y - 30) / 30) > 1.12) expect(plain.out.data[(y * W + x) * 4 + 2]).toBeLessThan(150);
      }
  });

  it("files only spare length, only narrower, and shows what was beside it", () => {
    const kept = draw(0.2, "painted", 0);
    const filed = draw(0.2, "painted", 0.4);
    expect(filed.widthAt(128)).toBeLessThan(kept.widthAt(128) - 6);
    expect(filed.widthAt(155)).toBe(kept.widthAt(155));
    const square = draw(1, "painted", 0.4);
    expect(square.widthAt(128)).toBe(kept.widthAt(128));
    expect(filedWidth(readForm([tapered(0.2)])!, 1, 0.4)).toBe(1);
  });
});

describe("a long design on a short nail", () => {
  const photo = { width: 240, height: 240, data: new Uint8ClampedArray(240 * 240 * 4).fill(190) };
  const look = { around: 2, along: 2, from: { x: 0, y: 0 }, hardness: 0.5, spare: 0, blur: 0.5, grain: 0 };
  const wear = (paint: (x: number, y: number) => number[], aspect: number) => {
    const [w, h] = [192, 320];
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...paint(x / w, y / h), 255], (y * w + x) * 4);
    const mask = ellipse(120, 120, 80, 96, -Math.PI / 2);
    const fit = { ...fitNail(mask, along(120, 120, -Math.PI / 2))!, roll: 0 };
    const out = { ...photo, data: photo.data.slice() };
    wearDesign(photo, out, mask, fit, { width: w, height: h, data, aspect }, { mode: "painted", shape: "almond", length: "short", shading: 0, look });
    return (x: number, s: number) => {
      const p = toPhoto(fit, x, s * fit.length);
      const k = (Math.round(p.y) * 240 + Math.round(p.x)) * 4;
      return [...out.data.slice(k, k + 3)];
    };
  };

  it("shows both ends of the design", () => {
    const at = wear((_, y) => (y < 0.15 ? [220, 20, 20] : y > 0.85 ? [20, 20, 220] : [230, 230, 230]), 2);
    expect(at(0, 0.93)[0]).toBeGreaterThan(at(0, 0.93)[2] + 80);
    expect(at(0, 0.07)[2]).toBeGreaterThan(at(0, 0.07)[0] + 80);
  });

  it("shrinks a round motif in proportion", () => {
    const aspect = 2;
    const at = wear((x, y) => (Math.hypot(x - 0.5, (y - 0.5) * aspect) < 0.35 ? [20, 20, 20] : [230, 230, 230]), aspect);
    let across = 0;
    let down = 0;
    for (let x = -39; x < 39; x++) if (at(x, 0.5)[0] < 110) across++;
    for (let i = 0; i < 96; i++) if (at(0, i / 96)[0] < 110) down++;
    expect(across).toBeLessThan(80 * 0.65);
    // At most the quarter squash, plus the nail looking wider face-on.
    expect(across / down).toBeGreaterThan(0.95);
    expect(across / down).toBeLessThan(1.6);
  });
});

describe("curved surface", () => {
  it.each([-0.9, -0.3, 0, 0.5, 1])("x -> column -> x round-trips at roll %s", (roll) => {
    const fit = { left: -20, right: 24, roll };
    for (const x of [-20, -11, 0, 13, 24]) expect(columnToX(xToColumn(x, fit), fit)).toBeCloseTo(x, 4);
  });

  it("shows the whole strip face-on and hides the far side when rolled", () => {
    const flat = { left: -20, right: 20, roll: 0 };
    expect(xToColumn(-20, flat)).toBeCloseTo(0, 6);
    expect(xToColumn(20, flat)).toBeCloseTo(1, 6);
    expect(xToColumn(0, flat)).toBeCloseTo(0.5, 6);
    const rolled = { ...flat, roll: 1 };
    expect(xToColumn(-20, rolled)).toBeCloseTo(0, 6);
    expect(xToColumn(20, rolled)).toBeLessThan(0.85);
  });
});

describe("fitNail", () => {
  it.each([0, 0.7, -1.4, 2.6])("recovers direction and size at angle %s", (angle) => {
    const fit = fitNail(ellipse(100, 90, 34, 50, angle), along(100, 90, angle))!;
    expect(fit.u.x).toBeCloseTo(Math.cos(angle), 1);
    expect(fit.u.y).toBeCloseTo(Math.sin(angle), 1);
    expect(fit.length).toBeGreaterThan(47);
    expect(fit.length).toBeLessThan(54);
    expect(fit.right - fit.left).toBeGreaterThan(31);
    expect(fit.right - fit.left).toBeLessThan(38);
  });

  it("points a wide nail along the finger, not along its longer side", () => {
    const fit = fitNail(ellipse(100, 100, 50, 30, 0), along(100, 100, 0))!;
    expect(fit.u.x).toBeGreaterThan(0.95);
  });

  it("rejects a speck", () => expect(fitNail(ellipse(50, 50, 3, 3, 0))).toBeNull());
});

describe("estimateRoll", () => {
  it("is zero for a centred, normally proportioned nail or an unknown finger", () => {
    expect(estimateRoll(41, 50, 0)).toBe(0);
    expect(estimateRoll(20, 50, null)).toBe(0);
  });
  it("needs both a narrow nail and a sideways position, and follows the side", () => {
    expect(estimateRoll(41, 50, 18)).toBe(0);
    expect(estimateRoll(20, 50, 18)).toBeGreaterThan(0.3);
    expect(estimateRoll(20, 50, -18)).toBeCloseTo(-estimateRoll(20, 50, 18), 9);
  });
});

describe("wearing a design", () => {
  const W = 220;
  const blank = (rgb: number[]) => {
    const data = new Uint8ClampedArray(W * W * 4);
    for (let i = 0; i < W * W; i++) data.set([...rgb, 255], i * 4);
    return { width: W, height: W, data };
  };
  const pixel = (img: { data: Uint8ClampedArray }, p: { x: number; y: number }) => {
    const k = (Math.round(p.y) * W + Math.round(p.x)) * 4;
    return [...img.data.slice(k, k + 3)];
  };
  const options: WearOptions = { mode: "painted", shape: "almond", length: "long", shading: 0 };

  // Design nail points right: red on its perp(u) side, blue opposite, white at the tip.
  const designMask = ellipse(100, 100, 40, 70, 0);
  const designFit = fitNail(designMask, along(100, 100, 0))!;
  const designPhoto = blank([0, 255, 0]);
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const p = toLocal(designFit, { x, y });
      if (designMask.data[(y - designMask.y0) * designMask.w + x - designMask.x0] !== 1 || x < designMask.x0 || x >= designMask.x0 + designMask.w) continue;
      designPhoto.data.set(p.y / designFit.length > 0.8 ? [255, 255, 255] : p.x > 0 ? [255, 0, 0] : [0, 0, 255], (y * W + x) * 4);
    }
  const design = unrollDesign(designPhoto, designFit);

  it("never copies what surrounds the design", () => {
    for (let i = 0; i < design.data.length; i += 4) {
      const onlyGreen = design.data[i + 1] > 60 && design.data[i] < 40 && design.data[i + 2] < 40;
      expect(onlyGreen).toBe(false);
    }
  });

  it("turns the design to the wearer's nail and stays inside the mask when painted", () => {
    const angle = -Math.PI / 2; // finger pointing up
    const mask = ellipse(110, 110, 36, 54, angle);
    const fit = fitNail(mask, along(110, 110, angle))!;
    const photo = blank([170, 130, 120]);
    const out = { ...photo, data: photo.data.slice() };
    wearDesign(photo, out, mask, fit, design, options);
    const [redSide, blueSide, tip] = [toPhoto(fit, 9, 22), toPhoto(fit, -13, 22), toPhoto(fit, 0, 50)].map((p) => pixel(out, p));
    expect(redSide[0]).toBeGreaterThan(redSide[2] + 80);
    expect(blueSide[2]).toBeGreaterThan(blueSide[0] + 80);
    expect(Math.min(...tip)).toBeGreaterThan(150);
    expect(pixel(out, toPhoto(fit, 0, fit.length + 8))).toEqual([170, 130, 120]);
  });

  it("runs past the fingertip as a press-on", () => {
    const mask = ellipse(110, 130, 36, 54, -Math.PI / 2);
    const fit = fitNail(mask, along(110, 130, -Math.PI / 2))!;
    const photo = blank([170, 130, 120]);
    const out = { ...photo, data: photo.data.slice() };
    wearDesign(photo, out, mask, fit, design, { ...options, mode: "press-on" });
    expect(pixel(out, toPhoto(fit, 0, fit.length * 1.5))).not.toEqual([170, 130, 120]);
    expect(pixel(out, toPhoto(fit, 0, fit.length * 2))).toEqual([170, 130, 120]);
  });

  it("gives an almond a narrow tip and a square a wide one", () => {
    const tipWidth = (shape: "almond" | "square") => {
      const rows = pressOnOutline(shape, 1.8);
      const row = rows[Math.floor(rows.length * 0.96)];
      return row.right - row.left;
    };
    expect(tipWidth("almond")).toBeLessThan(tipWidth("square") * 0.6);
  });
});

it("matches each nail to its own finger and leaves strays unmatched", () => {
  const masks = [ellipse(50, 50, 20, 30, 0), ellipse(120, 50, 20, 30, 0), ellipse(200, 200, 20, 30, 0)];
  const finger = (x: number, name: string) => ({ name, center: { x, y: 52 }, joint: { x, y: 90 }, tip: { x, y: 48 } });
  expect(matchFingers(masks, [finger(122, "b"), finger(49, "a")]).map((f) => f?.name ?? null)).toEqual(["a", "b", null]);
});

describe("reading a hand from its nails", () => {
  const nail = (x: number, y: number, angle: number) => fitNail(ellipse(x, y, 30, 44, angle), along(x, y, angle))!;
  // Curled fingers in a slanted row, thumb off to the side (in a shuffled order).
  const hand = [nail(430, 355, 2.1), nail(310, 455, 0), nail(556, 538, 2.2), nail(372, 262, 1.9), nail(480, 460, 2.1)];

  it("finds the thumb and counts the fingers away from it", () => {
    expect(nameFingers(hand)).toEqual(["Middle", "Thumb", "Pinky", "Index", "Ring"]);
  });
  it("does not guess when the nails are in a line or some are missing", () => {
    expect(nameFingers([0, 1, 2, 3, 4].map((i) => nail(60 + i * 60, 100, 1.5)))).toBeNull();
    expect(nameFingers(hand.slice(0, 4))).toBeNull();
  });
  it("turning a nail around twice changes nothing", () => {
    const twice = turnAround(turnAround(hand[0]));
    expect(twice.cuticle.x).toBeCloseTo(hand[0].cuticle.x, 6);
    expect(twice.left).toBeCloseTo(hand[0].left, 9);
    expect(turnAround(hand[0]).u.x).toBeCloseTo(-hand[0].u.x, 9);
  });
});

it("smooths a bump out of the outline but keeps the size", () => {
  const mask = ellipse(60, 60, 40, 60, -Math.PI / 2);
  const data = Float32Array.from(mask.data);
  const bump = Math.round(60 - mask.y0) * mask.w + Math.round(60 + 21 - mask.x0);
  for (const k of [bump, bump + 1, bump + 2, bump + mask.w, bump + mask.w + 1, bump + mask.w + 2]) data[k] = 1;
  const fit = fitNail({ ...mask, data }, along(60, 60, -Math.PI / 2))!;
  const edge = smoothOutline(fit);
  const middle = (fit.left + fit.right) / 2;
  expect(edge(middle, fit.length / 2)).toBeGreaterThan(15);
  expect(edge(22.5, fit.length / 2)).toBeLessThan(0);
  expect(Math.abs(edge(-20, fit.length / 2))).toBeLessThan(2.5);
});

it("removes glare from a plain nail but leaves artwork alone", () => {
  const make = (paint: (x: number, y: number) => number[]) => {
    const data = new Uint8ClampedArray(192 * 320 * 4);
    for (let y = 0; y < 320; y++) for (let x = 0; x < 192; x++) data.set([...paint(x, y), 255], (y * 192 + x) * 4);
    return { width: 192, height: 320, data, aspect: 1.6, valid: new Uint8Array(192 * 320).fill(1) };
  };
  const at = (t: { data: Uint8ClampedArray; width: number }, x: number, y: number) => {
    const k = t.width / 192;
    return [...t.data.slice((y * k * t.width + x * k) * 4, (y * k * t.width + x * k) * 4 + 3)];
  };
  const red = readDesign(make((x, y) => (x > 120 && x < 128 && y > 100 && y < 200 ? [250, 225, 225] : [160, 25, 30]))).texture;
  expect(at(red, 124, 150)[1]).toBeLessThan(60);
  const tipped = readDesign(make((_, y) => (y < 80 ? [250, 250, 250] : [225, 160, 160]))).texture;
  expect(Math.min(...at(tipped, 90, 30))).toBeGreaterThan(235);
});
