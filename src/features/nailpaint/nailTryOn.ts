/**
 * Reads a design off one nail and lays it onto another, using the curved
 * surface in nailSurface.ts both ways. No generative model; designReader.ts
 * cleans the design up in between.
 *
 *  - "painted": polish on the wearer's own nail, filling their mask exactly.
 *  - "press-on": the mask sets cuticle, width, direction and roll; the product's
 *    shape and length decide the outline, which may run past the fingertip.
 */
import { extensionRatio } from "@/features/vision/nailGeometry";
import type { Finger, NailLength, NailShape } from "@/types/nails";
import { sampleBilinearRGBA, type PixelBuffer } from "./curvedPlacement";
import { clamp, dot, hash2, labToRgb, luminance, norm, perp, rgbToLab, sub, trimmedMean, type Vec } from "./geometry";
import { readDesign, steepen, type FlatNail, type ReaderOptions } from "./designReader";
import { columnToFront, fitArtwork, type SeenRows } from "./fitArtwork";
import { readLook, surfaceAngles, type NailLook } from "./handPhoto";
import { columnToX, facing, HALF_ARC, rowAt, toLocal, toPhoto, TYPICAL_ASPECT, xToColumn, type FingerHint, type NailFit, type NailMask } from "./nailSurface";
import { boxBlur } from "./swatch";
import { rasterizeNailSilhouette } from "./syntheticRegion";

export type WearMode = "painted" | "press-on";

/**
 * "real" takes brightness, noise and reflections from measurements of the photo.
 * "natural" and "crisp" are the earlier looks, kept to compare with; "crisp" has
 * a bold white streak and deeper edges.
 */
export type Finish = "real" | "natural" | "crisp";

export interface WearOptions {
  mode: WearMode;
  /** Press-on only. "design" copies the shape and length of the nails in the design photo. */
  shape: NailShape | "design";
  /** Press-on only, and only with a chosen shape. */
  length: NailLength;
  /** 0 = flat design colours, 1 = fully lit like the wearer's own nail. */
  shading: number;
  /** The photo's light, focus and grain at this nail. Read from the photo when left out. */
  look?: NailLook;
  /** "natural" when left out. */
  finish?: Finish;
}

/** Glitter in a single-colour nail. Sizes are relative to the nail's unrolled width. */
export interface Glitter {
  /** Fine shimmer, 0 to 1. */
  grain: number;
  /** Separate flecks per square nail width. */
  density: number;
  radius: number;
  colour: [number, number, number];
}

/** Shape of a set of nails. */
export interface NailForm {
  /** Share of the full width, seen from the front, from cuticle to tip. */
  widths: number[];
  /** Length / width, seen from the front. */
  aspect: number;
}

/** Unrolled design: column across, tip in the first row. */
export interface DesignTexture {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  /** Length / unrolled width of the nail it came from. */
  aspect: number;
  /** The nail shape the design was worn on. Squoval when left out. */
  form?: NailForm;
  /** Only set for single-colour nails. */
  glitter?: Glitter;
  /** Flat artwork with plain margins: keeps its proportions instead of stretching to the nail. */
  drawn?: boolean;
  /** Brightness white paint had in the design's own photo. */
  white?: number;
  /** Skin colour of the hand it was photographed on. */
  skin?: [number, number, number];
  /** Softness of its photo, as a share of the nail's width. */
  focus?: number;
  /** Where the rows came from on the photographed nail. Needed to shrink the design without distorting it. */
  seen?: SeenRows;
}

/** White polish against the brightest surfaces of the same photo, measured on 30 real nails. */
export const WHITE_PAINT = 0.95;

/** The see-through base of a design, as Lab, or null when its paint hides the nail. */
const sheers = new WeakMap<DesignTexture, number[] | null>();
function sheerBase(design: DesignTexture): number[] | null {
  if (!design.skin) return null;
  const known = sheers.get(design);
  if (known !== undefined) return known;
  const skin = rgbToLab(...design.skin);
  const hue = Math.atan2(skin[2], skin[1]);
  const strength = Math.hypot(skin[1], skin[2]);
  const like: number[][] = [];
  let all = 0;
  for (let k = 0; k < design.width * design.height; k += 7) {
    all++;
    const lab = rgbToLab(design.data[k * 4], design.data[k * 4 + 1], design.data[k * 4 + 2]);
    const own = Math.hypot(lab[1], lab[2]) / Math.max(1, strength);
    if (Math.abs(Math.atan2(lab[2], lab[1]) - hue) < 0.4 && own > 0.45 && own < 1.5 && lab[0] > skin[0] - 14 && lab[0] < skin[0] + 24) like.push(lab);
  }
  const base = strength > 8 && like.length > all * 0.15 ? [0, 1, 2].map((c) => quantile(like.map((l) => l[c]), 0.5)) : null;
  sheers.set(design, base);
  return base;
}

/** Flat artwork turned to read from the other end of the nail. */
export function turnTexture(texture: DesignTexture): DesignTexture {
  const { width, height } = texture;
  const data = new Uint8ClampedArray(texture.data.length);
  for (let k = 0, last = width * height - 1; k <= last; k++) data.set(texture.data.subarray((last - k) * 4, (last - k) * 4 + 4), k * 4);
  return { ...texture, data };
}

interface Span {
  left: number;
  right: number;
}

const TEX_W = 192;
const TEX_H = 320;
/** Stay this far inside the design's outline, so skin never gets copied. */
const INSET = 0.06;

/** Keeps a pattern from being pinched to a point where the outline closes. */
const patternSpan = ({ left, right }: Span): Span => {
  const middle = (left + right) / 2;
  const half = Math.max((right - left) / 2, 0.25);
  return { left: middle - half, right: middle + half };
};

const columnsOf = (fit: NailFit, s: number): Span => {
  const row = rowAt(fit.rows, s);
  return { left: xToColumn(row.left, fit), right: xToColumn(row.right, fit) };
};

/** Flattens the design on one photographed nail, ready to wear. `reader` picks the experimental reader; off by default. */
export const unrollDesign = (photo: PixelBuffer, fit: NailFit, reader: ReaderOptions = {}): DesignTexture => {
  const flat = flattenDesign(photo, fit, 1, reader);
  const { kind, texture } = readDesign(flat, reader);
  // A large, sharp photo holds more detail than the design was read at.
  const finer = Math.min(3, Math.round(Math.min(fit.right - fit.left, (fit.length * TEX_W) / TEX_H) / TEX_W));
  return { ...(kind === "artwork" && finer > 1 ? restoreDetail(texture, flattenDesign(photo, fit, finer, reader)) : texture), seen: flat.seen };
};

/**
 * Puts the photo's own fine detail back into a cleaned design. Where cleaning
 * changed the picture, such as under a reflection, the cleaned version stays.
 */
function restoreDetail(clean: DesignTexture, photo: FlatNail): DesignTexture {
  const { width: w, height: h } = photo;
  const reach = Math.max(2, Math.round(w * 0.012));
  const blur = (f: Float32Array) => boxBlur(boxBlur(f, w, h, reach), w, h, reach);
  const px = [0, 0, 0, 0];
  const base = [0, 1, 2].map(() => new Float32Array(w * h));
  for (let k = 0; k < w * h; k++) {
    sampleBilinearRGBA(clean, ((k % w) + 0.5) / w, (((k / w) | 0) + 0.5) / h, px);
    for (let c = 0; c < 3; c++) base[c][k] = px[c];
  }
  const real = [0, 1, 2].map((c) => Float32Array.from({ length: w * h }, (_, k) => photo.data[k * 4 + c]));
  const [softBase, softReal] = [base.map(blur), real.map(blur)];
  // Evening out the light scales a colour; taking a reflection off changes it.
  const changed = blur(Float32Array.from({ length: w * h }, (_, k) => {
    const a = rgbToLab(softBase[0][k], softBase[1][k], softBase[2][k]);
    const b = rgbToLab(softReal[0][k], softReal[1][k], softReal[2][k]);
    return photo.valid[k] ? Math.hypot((a[0] - b[0]) * 0.6, a[1] - b[1], a[2] - b[2]) : 40;
  }));
  for (let k = 0; k < w * h; k++) {
    const trust = 1 - smoothstep(7, 15, changed[k]);
    for (let c = 0; c < 3; c++) base[c][k] += trust * (real[c][k] - softReal[c][k] + softBase[c][k] - base[c][k]);
  }
  // The wearer's photo may be sharper than the design's, so its edges are made crisp again.
  return { ...clean, width: w, height: h, data: steepen(base, w, h, Math.round(w / 96)) };
}

const FORM_STEPS = 48;
/** Front width of a nail whose unrolled width is 1. */
const FRONT = Math.sin(HALF_ARC) / HALF_ARC;

/**
 * The shape shared by a set of nails. One mask can be bumpy or seen at an
 * angle; the middle of the whole set is steadier. Nail sets are symmetrical.
 */
export function readForm(fits: NailFit[]): NailForm | undefined {
  if (!fits.length) return undefined;
  const widths = Array.from({ length: FORM_STEPS }, (_, i) =>
    quantile(fits.map((fit) => {
      const row = rowAt(fit.rows, i / (FORM_STEPS - 1));
      return (row.right - row.left) / quantile(fit.rows.map((r) => r.right - r.left), 0.95);
    }), 0.5),
  );
  const smooth = Array.from(boxBlur(Float32Array.from(widths), FORM_STEPS, 1, 1), (v) => Math.min(1, v));
  // From its widest part, a nail only ever narrows towards the tip.
  const widest = smooth.indexOf(Math.max(...smooth));
  for (let i = widest + 1; i < FORM_STEPS; i++) smooth[i] = Math.min(smooth[i], smooth[i - 1]);
  // Nails leaning away from the camera look short, so believe the longer ones.
  const aspect = quantile(fits.map((fit) => fit.length / (unrolledWidth(fit, fit.right - fit.left) * FRONT)), 0.6);
  return { widths: smooth, aspect };
}

/** Outline of a press-on in the design's own shape, as unrolled columns from cuticle to tip. */
const formOutline = (form: NailForm): Span[] =>
  form.widths.map((seen, i) => {
    // The cuticle end is drawn separately, so it is full width here.
    const w = i < form.widths.length * 0.35 ? 1 : seen;
    const half = Math.asin(clamp(w, 0, 1) * Math.sin(HALF_ARC)) / (2 * HALF_ARC);
    return { left: 0.5 - half, right: 0.5 + half };
  });

/**
 * How wide a painted nail may stay, `fromTip` widths from its tip, once the
 * part past the fingertip (`spare` widths long) is filed to the design's shape.
 */
export function filedWidth(form: NailForm, fromTip: number, spare: number): number {
  if (fromTip >= spare) return 1;
  const last = form.widths.length - 1;
  let start = last;
  while (start > 0 && form.widths[start] < 0.97) start--;
  const taper = (1 - start / last) * form.aspect;
  // A long taper is shortened to fit the length there is to file.
  const at = fromTip * Math.max(1, taper / spare);
  const i = clamp((1 - at / form.aspect) * last, 0, last);
  const k = Math.min(last - 1, Math.floor(i));
  return form.widths[k] + (form.widths[k + 1] - form.widths[k]) * (i - k);
}

/** The nail laid flat, with the photo's own light still on it. `finer` multiplies the texture's size. */
export function flattenDesign(photo: PixelBuffer, fit: NailFit, finer = 1, reader: ReaderOptions = {}): FlatNail {
  const [width, height] = [TEX_W * finer, TEX_H * finer];
  const data = new Uint8ClampedArray(width * height * 4);
  const valid = new Uint8Array(width * height);
  const px = [0, 0, 0, 0];
  const read = (x: number, y: number) => {
    const p = toPhoto(fit, x, y);
    sampleBilinearRGBA(photo, (p.x + 0.5) / photo.width, (p.y + 0.5) / photo.height, px);
  };
  const labAt = (x: number, y: number) => {
    read(x, y);
    return rgbToLab(px[0], px[1], px[2]);
  };
  /**
   * The mask can run slightly wide. Walks in from an edge until the photo looks
   * more like the nail than like what lies outside it. `size` is the nail's
   * extent in that direction; the answer is a share of it.
   */
  const skinDepth = (at: (d: number) => number[], size: number): number => {
    const least = Math.max(INSET, 2 / size);
    const outside = at(-0.07 * size);
    const nail = at(0.24 * size);
    if (labGap(outside, nail) < 16) return least;
    for (let d = least; d < 0.16; d += 0.01) {
      const here = at(d * size);
      if (labGap(here, outside) > 0.8 * labGap(here, nail)) return d > least ? d + 0.015 : least;
    }
    return least;
  };
  /** Follows its neighbours, because a real outline does not jump from row to row. */
  const steady = (depths: number[], reach: number) => {
    const typical = Float32Array.from(depths, (_, i) => quantile(depths.slice(Math.max(0, i - reach), i + reach + 1), 0.6));
    return boxBlur(boxBlur(typical, height, 1, reach), height, 1, reach);
  };
  const mid = (fit.left + fit.right) / 2;
  const quarter = (fit.right - fit.left) / 4;
  const ends = [0, 1].map((end) =>
    Math.min(0.2, quantile([-1, -0.5, 0, 0.5, 1].map((i) => skinDepth((d) => labAt(mid + i * quarter, end ? fit.length - d : d), fit.length)), 0.5)),
  );
  // Where a tip curls out of view, one side of the outline suddenly cuts in
  // while the other does not. Past there it shows the nail's underside or a gap.
  const breadth = fit.right - fit.left;
  for (let s = 0.5; s < 0.82; s += 0.01) {
    const [here, next] = [rowAt(fit.rows, s), rowAt(fit.rows, s + 0.15)];
    if (Math.abs(next.left - here.left + next.right - here.right) < 0.16 * breadth) continue;
    ends[1] = Math.max(ends[1], 1 - s - 0.03);
    break;
  }
  const heights = Array.from({ length: height }, (_, j) => ends[0] + (1 - (j + 0.5) / height) * (1 - ends[0] - ends[1]));
  const sides = [0, 1].map((side) => {
    const depths = heights.map((s) => {
      const row = rowAt(fit.rows, s);
      return skinDepth((d) => labAt(side ? row.right - d : row.left + d, s * fit.length), row.right - row.left);
    });
    // A mask runs wide along a whole side. One spot that looks like skin is a
    // brown or pink motif reaching the edge.
    const usual = quantile(depths, 0.4) + 0.015;
    return steady(depths.map((d) => Math.min(d, usual)), 28 * finer);
  });
  const beside = [0.15, 0.25, 0.35, 0.45].flatMap((s) => {
    const row = rowAt(fit.rows, s);
    const out = 0.09 * (row.right - row.left);
    return [labAt(row.left - out, s * fit.length), labAt(row.right + out, s * fit.length)];
  });
  const seen: SeenRows = {
    left: new Float32Array(height), right: new Float32Array(height), from: new Float32Array(height), to: new Float32Array(height),
    aspect: (fit.length * (1 - ends[0] - ends[1])) / (unrolledWidth(fit, fit.right - fit.left) * FRONT),
    // Only the experimental reader puts the read part back unstretched (see fitArtwork).
    ...(reader.designReaderV2 === true ? { unread: { cuticle: ends[0], tip: ends[1] } } : {}),
    skin: [0, 1, 2].map((c) => quantile(beside.map((l) => l[c]), 0.5)),
  };
  heights.forEach((s, j) => {
    const row = rowAt(fit.rows, s);
    const breadth = row.right - row.left;
    const left = row.left + sides[0][j] * breadth;
    const right = row.right - sides[1][j] * breadth;
    // The trimmed design stretches a little to reach the edges again. A narrow row is spread over
    // half the width or more, so a pattern is not pinched to a point; `from` and `to` say where the paint really is.
    const span = patternSpan({ left: xToColumn(left, fit), right: xToColumn(right, fit) });
    seen.left[j] = span.left;
    seen.right[j] = span.right;
    seen.from[j] = xToColumn(left, fit);
    seen.to[j] = xToColumn(right, fit);
    for (let i = 0; i < width; i++) {
      const wanted = columnToX(span.left + ((i + 0.5) / width) * (span.right - span.left), fit);
      const x = clamp(wanted, left, right);
      read(x, s * fit.length);
      data.set([px[0], px[1], px[2], 255], (j * width + i) * 4);
      valid[j * width + i] = Math.abs(x - wanted) < 0.5 ? 1 : 0;
    }
  });
  return { width, height, data, valid, aspect: fit.length / unrolledWidth(fit, fit.right - fit.left), seen };
}

const quantile = (values: ArrayLike<number>, q: number) => {
  const sorted = Float32Array.from(values).sort();
  return sorted[clamp(Math.floor(sorted.length * q), 0, sorted.length - 1)] ?? 0;
};
const labGap = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Width the nail would have laid flat, given how much of it shows. */
function unrolledWidth(fit: Pick<NailFit, "roll">, seen: number): number {
  const from = Math.max(-HALF_ARC, -Math.PI / 2 - fit.roll) + fit.roll;
  const to = Math.min(HALF_ARC, Math.PI / 2 - fit.roll) + fit.roll;
  return (2 * HALF_ARC * seen) / Math.max(0.1, Math.sin(to) - Math.sin(from));
}

/** Half-size copies, so a small nail averages the design instead of skipping pixels. */
type Picture = Pick<DesignTexture, "width" | "height" | "data">;
const smaller = new WeakMap<Picture, Picture>();
function atSize(texture: Picture, width: number): Picture {
  if (texture.width < width * 1.8 || texture.width < 16) return texture;
  let half = smaller.get(texture);
  if (!half) {
    const w = texture.width >> 1;
    const h = texture.height >> 1;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < 4; c++) {
          const k = (2 * y * texture.width + 2 * x) * 4 + c;
          const row = texture.width * 4;
          data[(y * w + x) * 4 + c] = (texture.data[k] + texture.data[k + 4] + texture.data[k + row] + texture.data[k + row + 4]) / 4;
        }
    half = { width: w, height: h, data };
    smaller.set(texture, half);
  }
  return atSize(half, width);
}

/**
 * A clean outline through a mask: distance inside the edge in pixels, negative
 * outside. Real nails are smooth, so only the slow changes in the outline are
 * kept; bumps are mask noise.
 */
export function smoothOutline(fit: NailFit): (x: number, y: number) => number {
  const cx = (fit.left + fit.right) / 2;
  const cy = fit.length / 2;
  const rx = (fit.right - fit.left) / 2;
  const ry = fit.length / 2;
  const STEPS = 180;
  const radius = new Float32Array(STEPS);
  for (let i = 0; i < STEPS; i++) {
    const t = (i / STEPS) * Math.PI * 2;
    const dx = Math.cos(t);
    const dy = Math.sin(t);
    let r = 1.5;
    for (; r > 0.2; r -= 0.01) {
      const y = cy + dy * r * ry;
      if (y < 0 || y > fit.length) continue;
      const row = rowAt(fit.rows, y / fit.length);
      const x = cx + dx * r * rx;
      if (x >= row.left && x <= row.right) break;
    }
    radius[i] = r;
  }
  const KEEP = 12;
  const waves = Array.from({ length: KEEP + 1 }, (_, n) => {
    let a = 0;
    let b = 0;
    radius.forEach((r, i) => {
      a += r * Math.cos((n * i * 2 * Math.PI) / STEPS);
      b += r * Math.sin((n * i * 2 * Math.PI) / STEPS);
    });
    const taper = n < 3 ? 1 : 1 - (n - 2) / (KEEP + 1);
    return { a: (a * (n ? 2 : 1) * taper) / STEPS, b: (b * 2 * taper) / STEPS };
  });
  const table = Float32Array.from({ length: 361 }, (_, i) => {
    const t = (i / 360) * Math.PI * 2;
    return waves.reduce((sum, w, n) => sum + w.a * Math.cos(n * t) + w.b * Math.sin(n * t), 0);
  });
  return (x, y) => {
    const px = (x - cx) / rx;
    const py = (y - cy) / ry;
    const r = Math.hypot(px, py);
    const turn = ((Math.atan2(py, px) / (Math.PI * 2) + 1) % 1) * 360;
    const i = Math.floor(turn);
    const edge = table[i] + (table[i + 1] - table[i]) * (turn - i);
    // Pixels per unit of r in this direction.
    const scaleHere = r > 1e-3 ? Math.hypot(x - cx, y - cy) / r : Math.min(rx, ry);
    return (edge - r) * scaleHere;
  };
}

/** Outline of a press-on, as unrolled columns from cuticle to tip. */
export function pressOnOutline(shape: NailShape, aspect: number): Span[] {
  const w = 200;
  const h = Math.max(40, Math.round(w * aspect));
  const silhouette = rasterizeNailSilhouette(shape, w, h);
  if (!silhouette) return [{ left: 0, right: 1 }, { left: 0, right: 1 }];
  const toColumn = (front: number) => (Math.asin(clamp((front * 2 - 1) * Math.sin(HALF_ARC), -1, 1)) + HALF_ARC) / (2 * HALF_ARC);
  const spans: Span[] = [];
  for (let y = silhouette.h - 1; y >= 0; y--) {
    let left = -1;
    let right = -1;
    for (let x = 0; x < silhouette.w; x++) {
      if (!silhouette.data[y * silhouette.w + x]) continue;
      if (left < 0) left = x;
      right = x + 1;
    }
    if (left >= 0) spans.push({ left: toColumn(left / silhouette.w), right: toColumn(right / silhouette.w) });
  }
  return spans;
}

/** Smooth light on the wearer's nail, ignoring skin outside the mask. */
function readLight(photo: PixelBuffer, mask: NailMask, fit: NailFit) {
  const weight = new Float32Array(mask.w * mask.h);
  const light = new Float32Array(mask.w * mask.h);
  const inside: number[] = [];
  for (let y = 0; y < mask.h; y++)
    for (let x = 0; x < mask.w; x++) {
      const k = y * mask.w + x;
      if (mask.data[k] < 0.5) continue;
      const p = ((y + mask.y0) * photo.width + x + mask.x0) * 4;
      const l = luminance(photo.data[p], photo.data[p + 1], photo.data[p + 2]);
      weight[k] = 1;
      light[k] = l;
      inside.push(l);
    }
  const r = Math.max(1, Math.round((fit.right - fit.left) * 0.07));
  const smoothWeight = boxBlur(boxBlur(weight, mask.w, mask.h, r), mask.w, mask.h, r);
  const smoothLight = boxBlur(boxBlur(light, mask.w, mask.h, r), mask.w, mask.h, r);
  const mean = Math.max(1, trimmedMean(inside));
  return {
    mean,
    /** Relative brightness at a photo point; pass points inside the nail. */
    at: (p: Vec) => {
      const x = clamp(Math.round(p.x) - mask.x0, 0, mask.w - 1);
      const y = clamp(Math.round(p.y) - mask.y0, 0, mask.h - 1);
      const k = y * mask.w + x;
      return smoothWeight[k] > 0.05 ? smoothLight[k] / smoothWeight[k] / mean : 1;
    },
  };
}

const smoothstep = (from: number, to: number, v: number) => {
  const t = clamp((v - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Picture values (0 to 255) to amounts of light, and back. */
const toLight = (v: number) => (v <= 10.31 ? v / 12.92 : 255 * ((v / 255 + 0.055) / 1.055) ** 2.4);
const fromLight = (v: number) => (v <= 0.798 ? Math.max(0, v) * 12.92 : 255 * (1.055 * (v / 255) ** (1 / 2.4) - 0.055));

/** Blurs `channels` interleaved values with a Gaussian of radius `sigma`, in place. */
function soften(data: Float32Array, w: number, h: number, channels: number, sigma: number) {
  if (sigma < 0.3) return;
  const reach = Math.ceil(sigma * 2.5);
  const kernel = Float32Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  const sum = kernel.reduce((a, b) => a + b, 0);
  const pass = (size: number, lines: number, step: number, next: number) => {
    const line = new Float32Array(size * channels);
    for (let l = 0; l < lines; l++) {
      for (let i = 0; i < size; i++) for (let c = 0; c < channels; c++) line[i * channels + c] = data[(l * next + i * step) * channels + c];
      for (let i = 0; i < size; i++)
        for (let c = 0; c < channels; c++) {
          let v = 0;
          for (let d = -reach; d <= reach; d++) v += kernel[d + reach] * line[clamp(i + d, 0, size - 1) * channels + c];
          data[(l * next + i * step) * channels + c] = v / sum;
        }
    }
  };
  pass(w, h, 1, w);
  pass(h, w, w, 1);
}

/**
 * How far from the cuticle each side of the nail first reaches its full width,
 * as a share of its length. Below that the nail is narrower than a press-on's strip.
 */
export function shoulders(fit: NailFit): { left: number; right: number } {
  const near = (fit.right - fit.left) * 0.025;
  const last = fit.rows.length - 1;
  const first = (reaches: (row: { left: number; right: number }) => boolean) => clamp(fit.rows.findIndex(reaches) / last, 0.15, 0.75);
  return { left: first((row) => row.left <= fit.left + near), right: first((row) => row.right >= fit.right - near) };
}

/** Paints one nail into `out`, which starts as a copy of `photo`. */
export function wearDesign(
  photo: PixelBuffer,
  out: { width: number; height: number; data: Uint8ClampedArray },
  mask: NailMask,
  fit: NailFit,
  design: DesignTexture,
  options: WearOptions,
): void {
  const pressOn = options.mode === "press-on";
  // A fitted press-on is exactly as wide as the natural nail.
  const box = { left: fit.left, right: fit.right, roll: fit.roll };
  const unrolled = unrolledWidth(fit, box.right - box.left);
  const front = unrolled * FRONT;
  let total = fit.length;
  let outline: Span[] = [];
  if (pressOn && options.shape === "design") {
    // Each nail keeps its own proportions, within reason for one set.
    const own = design.aspect / FRONT;
    const aspect = design.form ? clamp(own, design.form.aspect * 0.85, design.form.aspect * 1.15) : own;
    // A finger pointing away from the camera shortens its press-on as well.
    const leaning = clamp((fit.length / front) * TYPICAL_ASPECT, 0.65, 1);
    total = Math.max(fit.length, front * aspect * leaning);
    outline = design.form ? formOutline(design.form) : pressOnOutline("squoval", total / front);
  } else if (pressOn && options.shape !== "design") {
    total = fit.length * (1 + extensionRatio(options.length, options.shape));
    outline = pressOnOutline(options.shape, total / front);
  }
  const natural = smoothOutline(fit);
  const shoulder = shoulders(fit);

  // A long design on a short nail shrinks as a whole, so none of it is cut off or squashed.
  const fitting = !design.drawn && !design.glitter ? fitArtwork(design, total / front) : null;
  const texture = atSize(fitting ?? design, fitting ? front : unrolled);
  // All-over patterns have no background to show around them. Their middle
  // shrinks, easing wider towards the sides where the nail curves away.
  const centre = clamp((0.9 * unrolled * design.aspect) / total, 1, 1.36);
  // Drawn artwork shrinks to fit a short nail, and gains margin on a long one.
  const drawnAcross = Math.max(1, (design.aspect * unrolled) / total);
  const drawnAlong = Math.max(1, total / unrolled / design.aspect);

  const real = options.finish === "real";
  const light = readLight(photo, mask, fit);
  // Dim rooms dim the design a little; kept gentle so skin tone does not drive it.
  // The realistic look goes by what white looks like here, so no petal outshines the room.
  const dim = clamp((WHITE_PAINT * (options.look?.white ?? 255)) / (design.white ?? 250), 0.7, 1.05);
  const look0 = options.look ?? ({} as Partial<NailLook>);
  const exposure = real ? dim * (options.look?.shade ?? 1) : clamp((light.mean / 150) ** 0.3, 0.75, 1.04);
  // A clear or nude base shows the hand under it: on a lighter hand it is lighter.
  const sheer = real && look0.skin ? sheerBase(design) : null;
  const through = [1, 1, 1];
  const under = sheer ? labToRgb(sheer[0], sheer[1], sheer[2]) : through;
  if (sheer) {
    const [mine, theirs] = [rgbToLab(...look0.skin!), rgbToLab(...design.skin!)];
    // Mostly the lightness: hue also depends on what tint the polish has.
    const here = labToRgb(clamp(sheer[0] + 0.85 * (mine[0] - theirs[0]), 12, 90), sheer[1] + 0.6 * (mine[1] - theirs[1]), sheer[2] + 0.6 * (mine[2] - theirs[2]));
    for (let c = 0; c < 3; c++) through[c] = clamp((here[c] + 4) / (under[c] + 4), 0.5, 2.5);
  }
  const width = box.right - box.left;
  // Polish is far thinner than a press-on, and keeps just clear of the skin.
  const thin = real && !pressOn;
  const shadowReach = Math.max(1.5, width * (thin ? 0.035 : 0.07));
  const margin = shadowReach * 2 + 2;
  const corners = [
    toPhoto(fit, box.left - margin, -margin), toPhoto(fit, box.right + margin, -margin),
    toPhoto(fit, box.left - margin, total + margin), toPhoto(fit, box.right + margin, total + margin),
  ];
  const x1 = clamp(Math.floor(Math.min(...corners.map((c) => c.x))), 0, out.width);
  const x2 = clamp(Math.ceil(Math.max(...corners.map((c) => c.x))), 0, out.width);
  const y1 = clamp(Math.floor(Math.min(...corners.map((c) => c.y))), 0, out.height);
  const y2 = clamp(Math.ceil(Math.max(...corners.map((c) => c.y))), 0, out.height);
  const px = [0, 0, 0, 0];
  const look = options.look ?? readLook(photo, [fit])[0];
  const glint = look.around;
  const lifelike = options.finish !== "crisp";
  // A press-on has its own surface further out, so only polish shows the nail's own reflection.
  const mirror = lifelike && !pressOn ? look.mirror : undefined;
  const mirrored = (x: number, y: number) => {
    const [mx, my] = [x - mirror!.x0, y - mirror!.y0];
    return mx < 0 || my < 0 || mx >= mirror!.w || my >= mirror!.h ? 0 : mirror!.data[my * mirror!.w + mx];
  };
  /** Even a square tip has slightly rounded corners. */
  const roundedEnd = (toSide: number, toEnd: number) => {
    const round = width * 0.07;
    return toSide < round && toEnd < round ? round - Math.hypot(round - toSide, round - toEnd) : Math.min(toSide, toEnd);
  };
  /** Nail past the fingertip that could be filed, in nail widths. Too little is left alone. */
  const spareLength = !pressOn && design.form && look.spare > 0.14 ? (look.spare * fit.length) / width : 0;
  /** Pixels left of the filed edge, negative where nail has been filed away. */
  const filed = (x: number, y: number) =>
    (filedWidth(design.form!, Math.max(0, fit.length - y) / width, spareLength) * width) / 2 - Math.abs(x - (box.left + box.right) / 2);
  const [W, H] = [Math.max(0, x2 - x1), Math.max(0, y2 - y1)];
  if (!W || !H) return;
  /** The nail on its own (colour times coverage, then coverage), softened to the photo's focus before it is laid down. */
  const layer = new Float32Array(W * H * 4);
  const middle = toPhoto(fit, (box.left + box.right) / 2, fit.length / 2);

  for (let y = y1; y < y2; y++)
    for (let x = x1; x < x2; x++) {
      const p = toLocal(fit, { x, y });
      const s = p.y / total;
      const bed = p.y / fit.length;
      // A hair over the mask's edge, as polish covers the nail's pale rim.
      const onNail = natural(p.x, p.y) + width * (thin ? -0.014 * smoothstep(0.85, 0.65, bed) : 0.012);
      let inside = onNail;
      let span: Span;
      if (pressOn) {
        span = rowAt(outline, s);
        const toSide = Math.min(p.x - columnToX(span.left, box), columnToX(span.right, box) - p.x);
        const toEnd = total - p.y;
        let edge = roundedEnd(toSide, toEnd);
        // The cuticle end is always a clean curve.
        const curve = width * 0.42;
        if (p.y < curve) {
          const r = Math.hypot((p.x - (box.left + box.right) / 2) / (width / 2), (curve - p.y) / curve);
          edge = Math.min(p.y > 0 ? (1 - r) * curve : -Infinity, toEnd);
        }
        // The nail bed underneath stays covered, joined on without a notch.
        const bedEdge = onNail - width * 0.3 * smoothstep(0.3, 0.6, bed);
        const join = width * 0.05;
        const near = clamp(0.5 + (edge - bedEdge) / (2 * join), 0, 1);
        inside = edge === -Infinity ? onNail : bedEdge + (edge - bedEdge) * near + join * near * (1 - near);
        // From the cuticle to its widest point the wearer's own nail sets the
        // outline, so nothing lies on skin. Beyond that the press-on's shape takes over.
        const widest = p.x < (box.left + box.right) / 2 ? shoulder.left : shoulder.right;
        const free = smoothstep(widest * 0.9, widest + 0.2, bed);
        if (free < 1) inside = Math.min(inside, onNail + width * 0.6 * free * free);
        // Never wider than polish on the same nail would be.
        inside = Math.min(inside, Math.min(p.x - box.left, box.right - p.x) + width * 0.012);
      } else {
        span = columnsOf(fit, s);
        if (spareLength && p.y > fit.length - spareLength * width) inside = Math.min(onNail, roundedEnd(filed(p.x, p.y), fit.length - p.y));
      }
      const k = (y * out.width + x) * 4;
      const alpha = clamp(inside + 0.5, 0, 1);
      if (inside < onNail && alpha < 1 && onNail > -width * 0.04 - look.blur * 2.5 && !pressOn) {
        // Filed away: show what is just outside the nail instead. Going straight
        // out from its middle keeps the background joined up.
        const away = norm({ x: p.x - (box.left + box.right) / 2, y: p.y - fit.length / 2 });
        let clear = 0;
        while (natural(p.x + away.x * clear, p.y + away.y * clear) > -width * 0.04 - look.blur * 2.5 && clear < width) clear++;
        const beyond = [0, 0, 0];
        for (const d of [0, 2, 4]) {
          const q = toPhoto(fit, p.x + away.x * (clear + d), p.y + away.y * (clear + d));
          sampleBilinearRGBA(photo, (q.x + 0.5) / photo.width, (q.y + 0.5) / photo.height, px);
          for (let c = 0; c < 3; c++) beyond[c] += px[c] / 3;
        }
        out.data.set(beyond, k);
      }

      if (alpha < 1 && bed < 0.85) {
        // Contact shadow on the skin around the cuticle and sides.
        const near = Math.exp(-((Math.max(0, -inside) / shadowReach) ** 2));
        const outward = norm(sub({ x, y }, middle));
        const dark = 1 - (thin ? 0.6 : 1) * clamp(0.26 - 0.3 * dot(outward, look.from), 0.08, 0.42) * near * smoothstep(0.85, 0.55, bed) * (1 - alpha);
        for (let c = 0; c < 3; c++) out.data[k + c] *= dark;
      }
      if (alpha <= 0.003) continue;

      const column = clamp(xToColumn(p.x, box), 0, 1);
      const pattern = patternSpan(span);
      const u = clamp((column - pattern.left) / (pattern.right - pattern.left), 0, 1);
      if (design.drawn) sampleBilinearRGBA(texture, 0.5 + (column - 0.5) * drawnAcross, 0.5 + (0.5 - clamp(s, 0, 1)) * drawnAlong, px);
      else if (fitting) sampleBilinearRGBA(texture, columnToFront(column), 1 - clamp(s, 0, 1), px);
      else {
        const t = u * 2 - 1;
        sampleBilinearRGBA(texture, 0.5 + 0.5 * (centre * t + (1 - centre) * t ** 3), 1 - clamp(s, 0, 1), px);
      }

      // Past the fingertip there is background, not nail, so reuse light from the nail bed.
      const sample = clamp(bed, 0.12, 0.8);
      const row = rowAt(fit.rows, sample);
      const inset = (row.right - row.left) * 0.12;
      const lit = light.at(toPhoto(fit, clamp(p.x, row.left + inset, row.right - inset), sample * fit.length));
      const evenly = 1 + options.shading * 0.6 * (clamp(lit, 0.65, 1.25) - 1);
      const shade = [exposure, exposure, exposure];
      if (sheer) {
        const here = rgbToLab(px[0], px[1], px[2]);
        const clear = 1 - smoothstep(10, 24, Math.hypot((here[0] - sheer[0]) * 0.45, here[1] - sheer[1], here[2] - sheer[2]));
        for (let c = 0; c < 3; c++) {
          // Paler parts have less room to get lighter, or they would all turn white.
          const room = through[c] > 1 && px[c] > under[c] ? (under[c] * (255 - px[c])) / (px[c] * Math.max(1, 255 - under[c])) : 1;
          shade[c] += ((1 + (through[c] - 1) * room) * (look0.shade ?? 1) - exposure) * clear;
        }
      }
      // Colour deepens, rather than greys, where the surface curves away.
      const away = 1 - smoothstep(0, width * 0.17, inside) * (0.6 + 0.4 * Math.sqrt(facing(column, fit.roll)));
      const depth = 1 + (lifelike ? 0.12 : 0.55) * away;

      let fleck = 0;
      const { glitter } = design;
      if (glitter) {
        const lightHere = Math.exp(-((((column * 2 - 1) * HALF_ARC + fit.roll - glint) / 0.5) ** 2));
        const fine = Math.max(1.4, width / 60);
        const tone = 0.95 + 0.14 * lightHere + (0.08 + 0.4 * glitter.grain) * (hash2(Math.floor((column * unrolled) / fine), Math.floor(p.y / fine)) - 0.5);
        for (let c = 0; c < 3; c++) px[c] *= tone;
        // At most one round fleck per cell, mostly seen where the light falls.
        const pitch = clamp(0.75 / Math.sqrt(glitter.density + 1), glitter.radius * 2.6, 0.08);
        const cell = Math.max(2.5, pitch * unrolled);
        const gx = (column * unrolled) / cell;
        const gy = p.y / cell;
        const cx = Math.floor(gx);
        const cy = Math.floor(gy);
        const clump = hash2(cx >> 2, (cy >> 2) + 61) > 0.45 ? 1.5 : 0.35;
        if (hash2(cx + 5, cy + 17) < glitter.density * pitch * pitch * (0.3 + 1.4 * lightHere * clump)) {
          const size = Math.max(0.03, ((glitter.radius * unrolled) / cell) * (0.4 + 1.2 * hash2(cx + 31, cy + 7) ** 2));
          const off = Math.hypot(gx - cx - 0.25 - 0.5 * hash2(cx, cy + 41), gy - cy - 0.25 - 0.5 * hash2(cx + 23, cy));
          fleck = smoothstep(size + 0.7 / cell, size - 0.5 / cell, off) * (0.12 + 0.88 * hash2(cx + 3, cy + 29) ** 1.8);
        }
      }

      // Clear-coat reflection of one lamp or window. It falls where the surface
      // faces that light, so each nail shows it in its own place.
      const angles = surfaceAngles(column, s, fit);
      const across = angles.around - glint;
      const along = (angles.along - look.along) / 0.27;
      const edge = 0.03 + 0.05 * (1 - look.hardness);
      const reach = Math.max(0, 1 - along * along);
      const streakWidth = (0.085 - 0.03 * look.hardness) * Math.sqrt(reach) * (0.85 + 0.3 * clamp(0.5 + along / 2, 0, 1));
      const streak = smoothstep(streakWidth + edge, streakWidth - edge, Math.abs(across - 0.02 * along * along)) * smoothstep(0, 0.45, reach);
      const sheen = Math.exp(-((across / 0.42) ** 2)) * Math.exp(-((along / 2.2) ** 2));
      // Light bounced back from the far side.
      const partner = reach * Math.exp(-(((angles.around + glint * 1.1 + (glint < 0 ? -0.15 : 0.15)) / 0.1) ** 2));
      const tip = Math.exp(-(((inside - width * 0.075) / (width * 0.025)) ** 2)) * smoothstep(0.84, 0.93, s) * clamp(0.5 - along * 0.2, 0.2, 1);
      let lamp = (0.42 + 0.48 * look.hardness) * streak;
      if (mirror) lamp = 0.85 * smoothstep(0, 0.95, mirrored(x, y));
      else if (lifelike) {
        // Polish is never perfectly level, so a real reflection wavers, swells and
        // fades out, and is seldom pure white.
        const bend = 0.022 * Math.sin(along * 1.6 + fit.cuticle.x);
        const swell = 0.9 + 0.25 * Math.sin(along * 2.3 + fit.cuticle.y);
        const body = Math.max(0, 1 - (along / 0.85) ** 2);
        const off = (across - bend) / (0.028 + 0.05 * Math.sqrt(body) * swell * (1.3 - 0.5 * look.hardness));
        lamp = (0.26 + 0.38 * look.hardness) * Math.exp(-(Math.abs(off) ** 2.6)) * smoothstep(0, 0.7, body);
      }
      // Light added as light looks stronger, so the realistic look needs less of it. Set on photos of real polish.
      const gloss = clamp((real && !mirror ? 0.7 : 1) * lamp + (real ? 0.3 : 1) * (0.1 * sheen + 0.06 * partner + 0.12 * tip), 0, 0.92) * smoothstep(0, width * 0.05, inside);
      // Paint is a little lighter on the side facing the light.
      const turned = 1 + 0.16 * (Math.cos(across) * Math.cos(angles.along - look.along) - 0.85);
      const at = ((y - y1) * W + x - x1) * 4;
      for (let c = 0; c < 3; c++) {
        const colour = clamp(255 * (clamp(px[c], 0, 255) / 255) ** depth * shade[c] * evenly * turned, 0, 255);
        const value = colour + ((glitter?.colour[c] ?? 255) - colour) * fleck;
        const shone = mirror?.colour[c] ?? 250;
        // Light adds up in the world, not in a picture file's numbers.
        layer[at + c] = (real ? toLight(value) * (1 - gloss) + toLight(shone) * gloss : value + (shone - value) * gloss) * alpha;
      }
      layer[at + 3] = alpha;
    }

  const noise = look.noise ?? { strength: look.grain, size: look.blur * 0.7 };
  // Match the photo: its focus, then its grain, whose specks are as soft as the photo.
  // The design's own photo was not perfectly sharp either; that softness is already in.
  soften(layer, W, H, 4, Math.sqrt(Math.max(0, look.blur ** 2 - Math.max(0.5, real ? (design.focus ?? 0) * width * 0.85 : 0) ** 2)));
  const specks = Float32Array.from({ length: W * H }, (_, k) => hash2((k % W) + x1, ((k / W) | 0) + y1) - 0.5);
  soften(specks, W, H, 1, real ? noise.size : Math.min(1.2, look.blur * 0.7));
  if (real) {
    // Measured the way the photo's own noise was.
    const slow = boxBlur(boxBlur(specks, W, H, 2), W, H, 2);
    specks.forEach((v, k) => (specks[k] = v - slow[k]));
  }
  const level = Math.sqrt(specks.reduce((sum, v) => sum + v * v, 0) / specks.length) || 1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const at = (y * W + x) * 4;
      const alpha = layer[at + 3];
      if (alpha <= 0.003) continue;
      const k = ((y + y1) * out.width + x + x1) * 4;
      const grain = (specks[y * W + x] / level) * (real ? noise.strength : look.grain) * alpha;
      for (let c = 0; c < 3; c++) out.data[k + c] = real ? fromLight(toLight(out.data[k + c]) * (1 - alpha) + layer[at + c]) + grain : out.data[k + c] * (1 - alpha) + layer[at + c] + grain;
    }
}

const isSkin = (photo: PixelBuffer, p: Vec): boolean => {
  const x = Math.round(p.x);
  const y = Math.round(p.y);
  if (x < 0 || y < 0 || x >= photo.width || y >= photo.height) return false;
  const k = (y * photo.width + x) * 4;
  const [r, g, b] = [photo.data[k], photo.data[k + 1], photo.data[k + 2]];
  const cr = 0.5 * r - 0.419 * g - 0.081 * b;
  const cb = -0.169 * r - 0.331 * g + 0.5 * b;
  return cr > 4 && cr < 50 && cb > -55 && cb < -2;
};

/**
 * Finger direction for nails no detected hand explains. From each nail, skin
 * runs a long way back down the finger and stops soon past the tip. Fingers of
 * one hand are roughly parallel, so nails also vote for each other, and
 * `known` directions from a detected hand count too. With more nails than one hand
 * has, those further away or lying along another line count for less.
 */
export function guessFingers(photo: PixelBuffer, fits: NailFit[], known: { at: Vec; u: Vec }[] = []): FingerHint[] {
  // Thumbs go their own way, so they listen to the fingers less and do not vote.
  const thumb = fits.length === 5 ? findThumb(fits) : -1;
  const STEPS = 48;
  const direction = (i: number): Vec => ({ x: Math.cos((i / STEPS) * Math.PI * 2), y: Math.sin((i / STEPS) * Math.PI * 2) });
  const centers = fits.map((f) => toPhoto(f, (f.left + f.right) / 2, f.length / 2));
  const axes = fits.map((fit) => {
    const across = fit.right - fit.left;
    return { along: fit.length >= across ? fit.u : perp(fit.u), clear: Math.min(1, 2 * (Math.max(fit.length / across, across / fit.length) - 1)) };
  });
  /** How much a finger at a place, pointing along `line`, says about nail n, 0 to 1. */
  const weigh = (n: number, at: Vec, line: Vec, clear: number) => {
    if (fits.length + known.length <= 5) return 1;
    const away = Math.hypot(at.x - centers[n].x, at.y - centers[n].y) / (2 * Math.max(fits[n].length, fits[n].right - fits[n].left));
    return (1 - Math.min(axes[n].clear, clear) * (1 - smoothstep(0.5, 0.87, Math.abs(dot(axes[n].along, line))))) / (1 + away * away);
  };
  const own = fits.map((fit, n) => {
    const size = Math.sqrt(fit.length * (fit.right - fit.left));
    const brightness = (p: Vec) => {
      const k = (clamp(Math.round(p.y), 0, photo.height - 1) * photo.width + clamp(Math.round(p.x), 0, photo.width - 1)) * 4;
      return luminance(photo.data[k], photo.data[k + 1], photo.data[k + 2]);
    };
    const onNail = smoothOutline(fit);
    const reach = Array.from({ length: STEPS }, (_, i) => {
      const d = direction(i);
      const side = perp(d);
      let run = 0;
      for (const across of [-0.22, 0, 0.22]) {
        const at = (r: number) => ({ x: centers[n].x + (d.x * r + side.x * across) * size, y: centers[n].y + (d.y * r + side.y * across) * size });
        let r = 0.2;
        for (; r < 1.6; r += 0.05) {
          const p = toLocal(fit, at(r));
          if (onNail(p.x, p.y) < -0.08 * size) break;
        }
        // Follow the finger until it ends. On a curled hand there is more skin
        // beyond the tip, but a crease or shadow marks where the finger stops.
        for (let step = 0; step < 24; step++, r += 0.06) {
          if (!isSkin(photo, at(r)) || Math.abs(brightness(at(r + 0.06)) - brightness(at(r))) > 11) break;
          run++;
        }
      }
      return run / 72;
    });
    const elongation = Math.max(fit.length / (fit.right - fit.left), (fit.right - fit.left) / fit.length);
    const longAxis = axes[n].along;
    // Score of "the tip is this way": skin behind, none ahead, along the nail.
    return Array.from({ length: STEPS }, (_, i) => {
      let score = 0;
      for (let k = -3; k <= 3; k++) {
        const weight = (4 - Math.abs(k)) / 16;
        score += weight * (reach[(i + STEPS / 2 + k + STEPS) % STEPS] - reach[(i + k + STEPS) % STEPS]);
      }
      return score + Math.min(1, elongation - 1) * Math.abs(dot(direction(i), longAxis));
    });
  });
  return fits.map((fit, n) => {
    let best = 0;
    let bestScore = -Infinity;
    const says = own.map((_, m) => (m === n || m === thumb ? 0 : weigh(n, centers[m], axes[m].along, axes[m].clear)));
    const knows = known.map((k) => weigh(n, k.at, k.u, 1));
    const voters = Math.max(1, [...says, ...knows].reduce((sum, v) => sum + v, 0));
    const votes = n === thumb ? 0.1 : 0.7;
    for (let i = 0; i < STEPS; i++) {
      let others = 0;
      for (let m = 0; m < own.length; m++) others += says[m] * own[m][i];
      known.forEach((k, m) => (others += knows[m] * dot(direction(i), k.u)));
      const score = own[n][i] + (votes * others) / voters;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    const d = direction(best);
    const c = centers[n];
    return {
      joint: { x: c.x - d.x * fit.length, y: c.y - d.y * fit.length },
      tip: { x: c.x + d.x * fit.length * 0.3, y: c.y + d.y * fit.length * 0.3 },
    };
  });
}

/**
 * Nails worth copying a design from: whole, in focus, and not tiny next to the
 * rest. Focus is judged on the outline, because a plain nail has no detail inside.
 */
export function usableDesigns(photo: PixelBuffer, nails: { mask: NailMask; fit: NailFit }[]): boolean[] {
  const lum = (p: Vec) => {
    const k = (clamp(Math.round(p.y), 0, photo.height - 1) * photo.width + clamp(Math.round(p.x), 0, photo.width - 1)) * 4;
    return luminance(photo.data[k], photo.data[k + 1], photo.data[k + 2]);
  };
  const facts = nails.map(({ mask, fit }) => {
    const edge = 3;
    const whole = mask.x0 > edge && mask.y0 > edge && mask.x0 + mask.w < photo.width - edge && mask.y0 + mask.h < photo.height - edge;
    const steps: number[] = [];
    const reach = fit.length * 0.12;
    for (let i = 6; i < fit.rows.length - 6; i++) {
      const y = (i / (fit.rows.length - 1)) * fit.length;
      for (const x0 of [fit.rows[i].left, fit.rows[i].right]) {
        // Sharpest one-pixel-scale step, relative to the total change across the edge.
        let steepest = 0;
        let low = Infinity;
        let high = -Infinity;
        for (let d = -reach; d <= reach; d += 1) {
          const here = lum(toPhoto(fit, x0 + d, y));
          low = Math.min(low, here);
          high = Math.max(high, here);
          steepest = Math.max(steepest, Math.abs(lum(toPhoto(fit, x0 + d + 3, y)) - here));
        }
        if (high - low > 12) steps.push(steepest / (high - low));
      }
    }
    return { whole, area: fit.length * (fit.right - fit.left), focus: trimmedMean(steps, 0.4, 0.95) };
  });
  const area = Math.max(...facts.map((f) => f.area));
  const focus = Math.max(...facts.map((f) => f.focus));
  const good = facts.map((f) => f.whole && f.area > area * 0.25 && f.focus > focus * 0.45);
  return good.some(Boolean) ? good : facts.map(() => true);
}

/** Finds which finger each nail belongs to. Null where no finger is close enough. */
export function matchFingers<T extends { center: Vec; joint: Vec; tip: Vec }>(masks: NailMask[], fingers: T[]): (T | null)[] {
  const pairs: { m: number; f: number; d: number }[] = [];
  masks.forEach((mask, m) => {
    const c = { x: mask.x0 + mask.w / 2, y: mask.y0 + mask.h / 2 };
    const size = Math.max(mask.w, mask.h);
    fingers.forEach((finger, f) => {
      const axis = norm(sub(finger.tip, finger.joint));
      const d = sub(c, finger.center);
      // Landmarks slide along a finger more than they miss it sideways.
      const distance = Math.hypot(dot(d, axis) * 0.6, dot(d, perp(axis))) / size;
      if (distance < 0.9) pairs.push({ m, f, d: distance });
    });
  });
  const result: (T | null)[] = masks.map(() => null);
  const used = new Set<number>();
  for (const { m, f } of pairs.sort((a, b) => a.d - b.d)) {
    if (result[m] || used.has(f)) continue;
    result[m] = fingers[f];
    used.add(f);
  }
  return result;
}

const centerOf = (f: NailFit): Vec => toPhoto(f, (f.left + f.right) / 2, f.length / 2);

/** The thumb sits off the line the other four fingertips make. -1 when no nail clearly does. */
export function findThumb(fits: NailFit[]): number {
  const centers = fits.map(centerOf);
  const size = quantile(fits.map((f) => Math.sqrt(f.length * (f.right - f.left))), 0.5);
  const scores = centers.map((c, i) => {
    const rest = centers.filter((_, j) => j !== i);
    const mean = { x: 0, y: 0 };
    for (const p of rest) {
      mean.x += p.x / rest.length;
      mean.y += p.y / rest.length;
    }
    let [xx, yy, xy] = [0, 0, 0];
    for (const p of rest) {
      xx += (p.x - mean.x) ** 2;
      yy += (p.y - mean.y) ** 2;
      xy += (p.x - mean.x) * (p.y - mean.y);
    }
    const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
    const normal = { x: -Math.sin(angle), y: Math.cos(angle) };
    const off = (p: Vec) => Math.abs(dot(sub(p, mean), normal)) / size;
    return off(c) - 1.5 * Math.max(...rest.map(off));
  });
  const best = scores.indexOf(Math.max(...scores));
  return scores[best] > 0.2 ? best : -1;
}

/**
 * Names five nails of one hand from their layout alone, for photos where hand
 * tracking fails or disagrees. The thumb is found first; the others follow in order of distance from it.
 */
export function nameFingers(fits: NailFit[]): Finger[] | null {
  if (fits.length !== 5) return null;
  const centers = fits.map(centerOf);
  const thumb = findThumb(fits);
  if (thumb < 0) return null;
  const others = [0, 1, 2, 3, 4].filter((i) => i !== thumb);
  // Order along the line through the two fingertips furthest apart.
  let ends: [number, number] = [others[0], others[1]];
  let longest = 0;
  for (const i of others)
    for (const j of others) {
      const d = Math.hypot(centers[i].x - centers[j].x, centers[i].y - centers[j].y);
      if (d > longest) {
        longest = d;
        ends = [i, j];
      }
    }
  const fromThumb = (i: number) => Math.hypot(centers[i].x - centers[thumb].x, centers[i].y - centers[thumb].y);
  const [first, last] = fromThumb(ends[0]) <= fromThumb(ends[1]) ? ends : [ends[1], ends[0]];
  const line = sub(centers[last], centers[first]);
  others.sort((i, j) => dot(sub(centers[i], centers[first]), line) - dot(sub(centers[j], centers[first]), line));
  const names: Finger[] = [];
  names[thumb] = "Thumb";
  (["Index", "Middle", "Ring", "Pinky"] as const).forEach((name, i) => (names[others[i]] = name));
  return names;
}
