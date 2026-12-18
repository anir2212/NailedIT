/**
 * A repeatable check of design extraction. A known design is painted onto a
 * made-up photo of one nail (curved, lit from the side, with a window
 * reflection and skin around it), read back with the same code the try-on lab
 * uses, and compared with what was painted. No photo of anyone's hand is
 * needed: the designs are drawn here, or passed in as functions.
 *
 * Used by designCheck.test.ts and scripts/design-extraction-check.ts.
 */
import type { ReaderOptions } from "./designReader";
import { columnToFront, fitArtwork, type FrontView } from "./fitArtwork";
import { add, clamp, hash2, rgbToLab, scale, type Vec } from "./geometry";
import { facing, fitNail, HALF_ARC, straighten, toLocal, xToColumn, type NailFit, type NailMask } from "./nailSurface";
import { unrollDesign, type DesignTexture } from "./nailTryOn";

export type RGB = [number, number, number];

export interface TestDesign {
  name: string;
  /** Paint at a place on the nail: column 0..1 across the unrolled nail, s 0 at the cuticle to 1 at the tip. */
  paint: (column: number, s: number) => RGB;
  /** Which colour of `palette` is at a place, for designs made of flat colours. */
  region?: (column: number, s: number) => number;
  palette?: RGB[];
}

export type Outline = "squoval" | "almond";

export interface PhotoOptions extends ReaderOptions {
  // `designReaderV2` reads the photo back with the experimental reader. Off by default, as in the app.
  outline?: Outline;
  /** Turn of the nail in the photo, radians; 0 points the tip straight up. */
  tilt?: number;
  /** A window reflection across the nail. */
  glare?: boolean;
  /** Pixels the mask runs past the nail, as a real one often does. */
  grow?: number;
  /** Where the light comes from, as a turn around the nail (radians), and how much darker the sides are. */
  light?: { from: number; falloff: number };
}

const SIZE = { width: 360, height: 440 };
const LENGTH = 220;
const HALF = 68;
const SKIN: RGB = [214, 162, 138];
/** Where the window reflection falls: its middle column and its ends along the nail. */
const GLARE = { column: 0.66, from: 0.2, to: 0.82 };

/** Share of the full width the nail has at s, from the cuticle (0) to the tip (1). */
export function outlineWidth(outline: Outline, s: number): number {
  const cuticle = s < 0.12 ? 0.72 + 0.28 * Math.sqrt(1 - ((0.12 - s) / 0.12) ** 2) : 1;
  if (outline === "almond") return s > 0.55 ? cuticle * Math.max(0.1, Math.sqrt(1 - ((s - 0.55) / 0.45) ** 2)) : cuticle;
  return s > 0.9 ? cuticle * (1 - 0.35 * (1 - Math.sqrt(Math.max(0, 1 - ((s - 0.9) / 0.1) ** 2)))) : cuticle;
}

export interface DesignPhoto {
  photo: { width: number; height: number; data: Uint8ClampedArray };
  mask: NailMask;
  /** The fit the photo was drawn with. */
  truth: NailFit;
  hint: { joint: Vec; tip: Vec };
}

/** A photo of `design` worn on one nail. */
export function paintDesignPhoto(design: TestDesign, options: PhotoOptions = {}): DesignPhoto {
  const { outline = "squoval", tilt = 0, glare = true, grow = 1, light: lamp = { from: -0.15, falloff: 0.34 } } = options;
  const { width, height } = SIZE;
  const u = { x: Math.sin(tilt), y: -Math.cos(tilt) };
  const cuticle = { x: width / 2 - u.x * LENGTH * 0.5, y: height / 2 - u.y * LENGTH * 0.5 };
  const truth: NailFit = {
    cuticle, u, length: LENGTH, left: -HALF, right: HALF, roll: 0,
    rows: Array.from({ length: 64 }, (_, i) => {
      const half = HALF * outlineWidth(outline, i / 63);
      return { left: -half, right: half };
    }),
  };
  const rgb = new Float32Array(width * height * 3);
  const inside = new Float32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = toLocal(truth, { x, y });
      const s = p.y / LENGTH;
      const edge = Math.min(HALF * outlineWidth(outline, clamp(s, 0, 1)) - Math.abs(p.x), p.y, LENGTH - p.y);
      inside[y * width + x] = edge;
      const alpha = clamp(edge + 0.5, 0, 1);
      // Skin, a little darker right beside the nail.
      const shadow = edge < 0 ? 1 - 0.18 * Math.exp(-((edge / 5) ** 2)) : 1;
      const skin = SKIN.map((v) => v * shadow * (0.94 + 0.06 * (y / height)));
      const column = xToColumn(p.x, truth);
      const paint = design.paint(clamp(column, 0, 1), clamp(s, 0, 1));
      // Lit from the front (by default a little from the right); the sides curve into shade.
      const light = (1 - lamp.falloff + lamp.falloff * facing(clamp(column, 0, 1), lamp.from)) * (0.95 + 0.05 * s);
      let shine = 0;
      if (glare) {
        const across = Math.abs(column - GLARE.column);
        const along = Math.min(s - GLARE.from, GLARE.to - s);
        shine = 0.78 * clamp((0.045 - across) / 0.02, 0, 1) * clamp(along / 0.08, 0, 1);
      }
      for (let c = 0; c < 3; c++) {
        const lit = paint[c] * light;
        const nail = lit + (252 - lit) * shine;
        rgb[(y * width + x) * 3 + c] = skin[c] * (1 - alpha) + nail * alpha;
      }
    }
  // A camera is never perfectly sharp, and never free of noise.
  const data = new Uint8ClampedArray(width * height * 4);
  const at = (x: number, y: number, c: number) => rgb[(clamp(y, 0, height - 1) * width + clamp(x, 0, width - 1)) * 3 + c];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const grain = (hash2(x, y) - 0.5) * 6;
      for (let c = 0; c < 3; c++) {
        const soft = (4 * at(x, y, c) + at(x - 1, y, c) + at(x + 1, y, c) + at(x, y - 1, c) + at(x, y + 1, c)) / 8;
        data[(y * width + x) * 4 + c] = soft + grain;
      }
      data[(y * width + x) * 4 + 3] = 255;
    }
  // The mask: a bounding box around the nail, a little wide.
  let [x0, y0, x1, y1] = [width, height, 0, 0];
  for (let k = 0; k < width * height; k++)
    if (inside[k] > -grow - 2) {
      x0 = Math.min(x0, k % width); x1 = Math.max(x1, k % width);
      y0 = Math.min(y0, (k / width) | 0); y1 = Math.max(y1, (k / width) | 0);
    }
  const mask: NailMask = { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1, data: new Float32Array((x1 - x0 + 1) * (y1 - y0 + 1)) };
  const m = mask.data as Float32Array;
  for (let y = 0; y < mask.h; y++)
    for (let x = 0; x < mask.w; x++) m[y * mask.w + x] = clamp(inside[(y + y0) * width + x + x0] + grow + 0.5, 0, 1);
  const hint = { joint: add(cuticle, scale(u, -LENGTH * 0.5)), tip: add(cuticle, scale(u, LENGTH * 1.2)) };
  return { photo: { width, height, data }, mask, truth, hint };
}

/** Reads the design back the way the try-on lab does: fit, straighten, unroll. */
export function readBack(shot: DesignPhoto, reader: ReaderOptions = {}): { texture: DesignTexture; fit: NailFit } {
  const rough = fitNail(shot.mask, shot.hint);
  if (!rough) throw new Error("The test nail could not be fitted.");
  const fit = straighten(shot.mask, rough);
  return { texture: unrollDesign(shot.photo, fit, { designReaderV2: reader.designReaderV2 === true }), fit };
}

/** Length / width of the test nail, seen from the front. */
export const FRONT_ASPECT = LENGTH / (2 * HALF);

const frontToColumn = (x: number) => (Math.asin(clamp((x * 2 - 1) * Math.sin(HALF_ARC), -1, 1)) / HALF_ARC + 1) / 2;
const deltaE = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const median = (values: number[]) => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

export interface RegionScore {
  /** Median ΔE76 from its paint, where it was painted and found, away from its edges. */
  colour: number;
  /** Area in the result / area painted, over the inside of the nail. */
  area: number;
  /** Overlap / union with where it was painted. */
  overlap: number;
  /** How far its middle moved, in nail widths: across, along (positive towards the tip). */
  moved: [number, number];
  /** Furthest any row of it moved sideways from where it was painted, in nail widths: a straight line bending. */
  bend: number;
}

export interface Score {
  /** Median colour difference (CIELAB ΔE76) over the inside of the nail, as painted vs as read. */
  error: number;
  /** Mean shift in colour over the whole nail (ΔE between the mean Lab colours). */
  cast: number;
  /** Mean overlap of the regions (flat-colour designs only); and the same with the result upside down or mirrored. */
  overlap?: number;
  upsideDown?: number;
  mirrored?: number;
  regions?: RegionScore[];
}

/**
 * Compares a front view of the design with what was painted. The view's top
 * row is the tip; it is taken to cover the whole nail, cuticle to tip and side
 * to side, which is what the try-on lays onto the wearer's nail.
 */
export function score(view: FrontView, design: TestDesign, outline: Outline = "squoval"): Score {
  const { width: w, height: h, data } = view;
  const keep: number[] = [];
  const truthLab: number[][] = [];
  const readLab: number[][] = [];
  const truthRegion: number[] = [];
  const at = (x: number, y: number) => ({ column: frontToColumn((x + 0.5) / w), s: 1 - (y + 0.5) / h });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const { column, s } = at(x, y);
      // Well inside the outline, where the design is really on the nail.
      if (Math.abs((x + 0.5) / w - 0.5) * 2 > outlineWidth(outline, s) - 0.08 || s < 0.04 || s > 0.96) continue;
      const k = y * w + x;
      keep.push(k);
      truthLab.push(rgbToLab(...design.paint(column, s)));
      readLab.push(rgbToLab(data[k * 4], data[k * 4 + 1], data[k * 4 + 2]));
      if (design.region) truthRegion.push(design.region(column, s));
    }
  const mean = (list: number[][]) => [0, 1, 2].map((c) => list.reduce((sum, v) => sum + v[c], 0) / list.length);
  const result: Score = {
    error: median(truthLab.map((t, i) => deltaE(t, readLab[i]))),
    cast: deltaE(mean(truthLab), mean(readLab)),
  };
  if (!design.region || !design.palette) return result;
  const paletteLab = design.palette.map((c) => rgbToLab(...c));
  const nearest = (lab: number[]) => paletteLab.reduce((best, p, i) => (deltaE(lab, p) < deltaE(lab, paletteLab[best]) ? i : best), 0);
  const label = new Int16Array(w * h).fill(-1);
  keep.forEach((k, i) => (label[k] = nearest(readLab[i])));
  const truthAt = new Int16Array(w * h).fill(-1);
  keep.forEach((k, i) => (truthAt[k] = truthRegion[i]));
  const overlapOf = (map: (x: number, y: number) => number) =>
    paletteLab.map((_, r) => {
      let [both, either] = [0, 0];
      for (const k of keep) {
        const a = truthAt[k] === r;
        const b = label[map(k % w, (k / w) | 0)] === r;
        if (a && b) both++;
        if (a || b) either++;
      }
      return either ? both / either : 1;
    });
  const meanOf = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const plain = overlapOf((x, y) => y * w + x);
  result.overlap = meanOf(plain);
  result.upsideDown = meanOf(overlapOf((x, y) => (h - 1 - y) * w + x));
  result.mirrored = meanOf(overlapOf((x, y) => y * w + (w - 1 - x)));
  result.regions = paletteLab.map((p, r) => {
    const painted = keep.filter((k) => truthAt[k] === r);
    const read = keep.filter((k) => label[k] === r);
    // Colour only where the region was painted and found, away from its edges.
    const solid: number[] = [];
    keep.forEach((k, i) => {
      if (truthAt[k] !== r || label[k] !== r) return;
      const [x, y] = [k % w, (k / w) | 0];
      if ([[-6, 0], [6, 0], [0, -6], [0, 6]].every(([dx, dy]) => truthAt[clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)] === r)) solid.push(deltaE(readLab[i], p));
    });
    const centre = (list: number[]) => [meanOf(list.map((k) => (k % w) / w)), meanOf(list.map((k) => -((k / w) | 0) / w))];
    const [a, b] = [centre(painted), centre(read)];
    // Row by row, where both have a few pixels of it.
    const across = (list: number[]) => {
      const rows = new Map<number, number[]>();
      for (const k of list) rows.set((k / w) | 0, [...(rows.get((k / w) | 0) ?? []), (k % w) / w]);
      return rows;
    };
    const [paintedRows, readRows] = [across(painted), across(read)];
    let bend = 0;
    for (const [y, xs] of paintedRows) {
      const found = readRows.get(y);
      if (xs.length >= 3 && found && found.length >= 3) bend = Math.max(bend, Math.abs(meanOf(found) - meanOf(xs)));
    }
    return {
      colour: median(solid),
      area: read.length / Math.max(1, painted.length),
      overlap: plain[r],
      moved: [b[0] - a[0], b[1] - a[1]] as [number, number],
      bend,
    };
  });
  return result;
}

/** Extracts `design` from a made-up photo and fits it to a nail of `aspect` (length / width from the front). */
export function roundTrip(design: TestDesign, options: PhotoOptions = {}, aspect = FRONT_ASPECT) {
  const shot = paintDesignPhoto(design, options);
  const { texture, fit } = readBack(shot, options);
  const view = fitArtwork(texture, aspect);
  if (!view) throw new Error("No front view.");
  const seen = texture.seen!;
  const middle = (list: Float32Array) => median(Array.from(list));
  // How much of the nail the design was read from, as seen from the front; the rest takes the paint nearest to it.
  const kept = {
    length: (seen.aspect * (fit.right - fit.left)) / fit.length,
    width: columnToFront(middle(seen.to)) - columnToFront(middle(seen.from)),
  };
  return { shot, texture, fit, view, kept, score: score(view, design, options.outline) };
}

/**
 * What is left of the photo's reflection in the design: the same design read
 * from a photo without one is compared column by column, and the worst column's
 * mean colour difference (ΔE76) over the middle of the nail is returned.
 */
export function reflectionLeft(design: TestDesign, options: PhotoOptions = {}, aspect = FRONT_ASPECT): number {
  const read = (glare: boolean) => fitArtwork(readBack(paintDesignPhoto(design, { ...options, glare }), options).texture, aspect)!;
  const [shone, clean] = [read(true), read(false)];
  const { width: w, height: h } = shone;
  let worst = 0;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let n = 0;
    for (let y = Math.round(h * 0.3); y < h * 0.7; y++) {
      const k = (y * w + x) * 4;
      sum += deltaE(rgbToLab(shone.data[k], shone.data[k + 1], shone.data[k + 2]), rgbToLab(clean.data[k], clean.data[k + 1], clean.data[k + 2]));
      n++;
    }
    worst = Math.max(worst, sum / n);
  }
  return worst;
}

/** Designs made of flat colours, each aimed at one way extraction can go wrong. */
export const DESIGNS: TestDesign[] = (() => {
  const flat = (name: string, palette: RGB[], region: (column: number, s: number) => number): TestDesign => ({
    name, palette, region, paint: (column, s) => palette[region(column, s)],
  });
  const front = (column: number) => (Math.sin((column * 2 - 1) * HALF_ARC) / Math.sin(HALF_ARC) + 1) / 2;
  /** Distance in nail widths, as seen from the front. */
  const away = (column: number, s: number, x: number, y: number) => Math.hypot(front(column) - x, (s - y) * FRONT_ASPECT);
  return [
    flat("plain red", [[190, 25, 45]], () => 0),
    flat("nude with a white French tip", [[232, 180, 170], [248, 248, 246]], (_, s) => (s > 0.8 ? 1 : 0)),
    flat("navy with a gold moon at the cuticle", [[28, 32, 70], [214, 170, 80]], (c, s) => (away(c, s, 0.5, 0.02) < 0.3 ? 1 : 0)),
    flat("pink with one white dot near the tip", [[236, 150, 175], [250, 250, 250]], (c, s) => (away(c, s, 0.5, 0.82) < 0.14 ? 1 : 0)),
    flat("blue with white petals", [[70, 120, 190], [248, 248, 250]], (c, s) => {
      const [x, y] = [front(c) - 0.5, (s - 0.5) * FRONT_ASPECT];
      return Math.hypot(x, y) < 0.36 && Math.cos(5 * Math.atan2(y, x)) > 0.25 ? 1 : 0;
    }),
    flat("white with a black line along one side", [[244, 242, 238], [30, 30, 34]], (c) => (Math.abs(front(c) - 0.2) < 0.035 ? 1 : 0)),
    flat("diagonal colour blocks", [[230, 40, 40], [250, 210, 30], [30, 30, 30]], (c, s) => {
      const t = front(c) + s * 0.6;
      return t < 0.55 ? 2 : t < 1.05 ? 0 : 1;
    }),
    flat("green with a red heart off to one side", [[60, 150, 90], [200, 20, 50]], (c, s) => {
      const [x, y] = [(front(c) - 0.7) / 0.18, ((s - 0.45) * FRONT_ASPECT) / 0.18];
      return (x * x + (y - Math.sqrt(Math.abs(x)) * 0.8) ** 2) < 1 ? 1 : 0;
    }),
  ];
})();

/**
 * Designs and photos kept apart from DESIGNS: nothing in the reader was tuned
 * on them, so they show whether a change holds beyond the cases it was made on.
 * Their photos are lit from other sides, with darker or lighter sides.
 */
export const HELD_OUT: { design: TestDesign; options: PhotoOptions }[] = (() => {
  const flat = (name: string, palette: RGB[], region: (column: number, s: number) => number): TestDesign => ({
    name, palette, region, paint: (column, s) => palette[region(column, s)],
  });
  const front = (column: number) => (Math.sin((column * 2 - 1) * HALF_ARC) / Math.sin(HALF_ARC) + 1) / 2;
  const designs = [
    flat("plain teal", [[40, 120, 130]], () => 0),
    flat("plain nude, close to the skin", [[226, 176, 160]], () => 0),
    flat("plain lilac", [[190, 160, 220]], () => 0),
    flat("orange with a wide cream half moon at the cuticle", [[235, 120, 40], [250, 240, 220]], (c, s) =>
      Math.hypot(front(c) - 0.5, s * FRONT_ASPECT) < 0.4 ? 1 : 0),
    flat("cream with a thin black diagonal", [[240, 232, 214], [25, 25, 30]], (c, s) =>
      Math.abs(front(c) - (0.12 + 0.76 * s)) < 0.03 ? 1 : 0),
    flat("grey with stripes close to both sides", [[150, 150, 160], [250, 220, 60]], (c) =>
      Math.abs(front(c) - 0.13) < 0.03 || Math.abs(front(c) - 0.87) < 0.03 ? 1 : 0),
    flat("black with a thin pink line across near the tip", [[20, 20, 24], [240, 120, 170]], (_, s) =>
      Math.abs(s - 0.88) < 0.025 ? 1 : 0),
  ];
  const photos: PhotoOptions[] = [
    { outline: "squoval", tilt: -0.2, light: { from: 0.3, falloff: 0.45 } },
    { outline: "almond", tilt: 0.15, light: { from: -0.4, falloff: 0.22 }, grow: 3 },
  ];
  return designs.flatMap((design) => photos.map((options) => ({ design, options })));
})();
