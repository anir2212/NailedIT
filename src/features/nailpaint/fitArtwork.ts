/**
 * Fits a design from one nail onto a nail of other proportions: first laid out
 * as seen from the front, then warped so its motifs keep their shape.
 */
import { clamp, rgbToLab } from "./geometry";
import { HALF_ARC } from "./nailSurface";
import type { DesignTexture } from "./nailTryOn";
import { retarget, type Picture } from "./retarget";
import { boxBlur } from "./swatch";

/** Where each row of a design texture sat on the photographed nail. */
export interface SeenRows {
  /** Columns the row's ends were read from, 0 to 1 across the unrolled nail. */
  left: Float32Array;
  right: Float32Array;
  /** Columns between which the photo really showed paint. */
  from: Float32Array;
  to: Float32Array;
  /** Length of the part that was read / width of the nail, both seen from the front. */
  aspect: number;
  /**
   * Shares of the nail's length left unread at the cuticle and at the tip, so
   * the part that was read can go back where it came from, unstretched. Only
   * the experimental reader (`designReaderV2`) sets it; without it the design
   * is stretched to fill the nail, as the 17 Dec reader did.
   */
  unread?: { cuticle: number; tip: number };
  /** Colour of the finger beside the nail, as Lab. */
  skin?: number[];
}

/** Front view of a design seen on a screen this wide. */
const W = 448;

export interface FrontView {
  width: number;
  height: number;
  /** RGBA, as wide as the nail it is for. */
  data: Uint8ClampedArray;
}

const fronts = new WeakMap<DesignTexture, Picture>();
const fitted = new WeakMap<DesignTexture, Map<string, FrontView>>();

/** Position across the front view, 0 to 1, to column on the unrolled nail. */
const frontToColumn = (x: number) => (Math.asin(clamp((x * 2 - 1) * Math.sin(HALF_ARC), -1, 1)) / HALF_ARC + 1) / 2;
/** Column on the unrolled nail to position across its front view. */
export const columnToFront = (column: number) => (Math.sin((clamp(column, 0, 1) * 2 - 1) * HALF_ARC) / Math.sin(HALF_ARC) + 1) / 2;

const gap = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A bit of finger caught at the nail's edge: the hue of the skin next to it, often in shadow. */
function likeSkin(c: number[], skin: number[]): boolean {
  const strength = Math.hypot(c[1], c[2]);
  const turn = Math.abs(Math.atan2(c[2], c[1]) - Math.atan2(skin[2], skin[1]));
  return strength > 8 && turn < 0.5 && c[0] < skin[0] + 8 && c[0] > skin[0] - 30;
}

/**
 * The design as seen from the front, filling a rectangle. Where the old nail
 * narrows, the middle of a row stays as it is and its sides stretch to fit.
 *
 * With the experimental reader (`seen.unread` set) it instead covers the whole
 * nail, cuticle to tip and side to side. The part that was read goes back where
 * it was on the photographed nail, unstretched. What was not read takes paint from the
 * part that was, so nothing outside it is ever copied: where the photographed
 * nail narrows (its cuticle corners, a pointed tip) the paint carries on along
 * the nail from the last row that reached that far out, as a stripe would;
 * the rim kept clear of skin down each side takes the paint beside it.
 */
function frontOf(texture: DesignTexture, seen: SeenRows): Picture {
  const w = W;
  const px = [0, 0, 0, 0];
  const rows = seen.left.length;
  const sides = [seen.from, seen.to].map((line) => Array.from(line, (v) => columnToFront(v)));
  const labAt = (j: number, x: number) => {
    sampleTexture(texture, (frontToColumn(x) - seen.left[j]) / (seen.right[j] - seen.left[j]), (j + 0.5) / rows, px);
    return rgbToLab(px[0], px[1], px[2]);
  };
  // A sliver of finger or shadow at a side would show once the sides are stretched or carried out to the edge. Walks in to where the paint is sure.
  const ends = sides.map((line, side) => {
    const depth = line.map((edge, j) => {
      const into = (d: number) => labAt(j, clamp(edge + (side ? -d : d), 0, 1));
      const paint = into(0.22);
      const { skin } = seen;
      if (!skin) return 0.03;
      let d = 0.03;
      // Finger at the side glows: the skin's hue, but stronger than the paint next to it.
      // Cherries and pumpkins are of that hue as well, but far more colourful.
      const strength = (c: number[]) => Math.hypot(c[1], c[2]);
      const finger = (c: number[]) =>
        likeSkin(c, skin) && strength(c) < strength(skin) * 1.45 &&
        ((gap(paint, skin) > 18 && gap(c, skin) < gap(c, paint)) || strength(c) > strength(paint) + 9);
      while (d < 0.12 && finger(into(d))) d += 0.01;
      return d;
    });
    const reach = Math.round(rows * 0.04);
    const steady = depth.map((_, j) => Math.max(...depth.slice(Math.max(0, j - reach), j + reach + 1)));
    return boxBlur(Float32Array.from(line, (edge, j) => edge + (side ? -steady[j] : steady[j])), 1, rows, reach);
  });
  // The last bit of a pointed tip is mostly edge, with little paint to go by.
  const wide = (j: number) => ends[1][j] - ends[0][j] > 0.45;
  const least = Math.round(rows * 0.05);
  let first = 0;
  let last = rows - 1;
  while (first < least && !wide(first)) first++;
  while (rows - 1 - last < least && !wide(last)) last--;
  if (!seen.unread) return stretched(texture, seen, ends, first, last);
  const { cuticle, tip } = seen.unread;
  const read = Math.max(0.05, 1 - cuticle - tip);
  const h = Math.max(32, Math.round((W * seen.aspect) / read));
  const inside = (j: number, x: number) => x >= ends[0][j] && x <= ends[1][j];
  // For each place across, the first and last rows that were read there.
  const reached = Array.from({ length: w }, (_, x) => {
    let [from, to] = [-1, -1];
    for (let j = first; j <= last; j++)
      if (inside(j, (x + 0.5) / w)) {
        if (from < 0) from = j;
        to = j;
      }
    return { from, to };
  });
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    // Rows run from the tip; s is the share of the whole nail from its cuticle.
    const s = 1 - (y + 0.5) / h;
    const v = clamp((1 - tip - s) / read, (first + 0.5) / rows, (last + 0.5) / rows);
    const row = clamp(Math.round(v * rows - 0.5), 0, rows - 1);
    for (let x = 0; x < w; x++) {
      const across = (x + 0.5) / w;
      let [j, at] = [row, v];
      const { from, to } = reached[x];
      if (!inside(j, across) && from >= 0 && (j < from || j > to)) {
        j = clamp(j, from, to);
        at = (j + 0.5) / rows;
      }
      const column = frontToColumn(clamp(across, ends[0][j], ends[1][j]));
      sampleTexture(texture, (column - seen.left[j]) / (seen.right[j] - seen.left[j]), at, px);
      for (let c = 0; c < 3; c++) rgb[(y * w + x) * 3 + c] = px[c];
    }
  }
  return { width: w, height: h, rgb };
}

/** The 17 Dec layout: the rows that were read fill the picture, their sides stretched to its edges. */
function stretched(texture: DesignTexture, seen: SeenRows, ends: Float32Array[], first: number, last: number): Picture {
  const w = W;
  const px = [0, 0, 0, 0];
  const rows = seen.left.length;
  const h = Math.max(32, Math.round((W * seen.aspect * (last + 1 - first)) / rows));
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const v = (first + ((y + 0.5) / h) * (last + 1 - first)) / rows;
    const j = clamp(Math.round(v * rows - 0.5), 0, rows - 1);
    const middle = (ends[0][j] + ends[1][j]) / 2;
    const half = clamp(ends[1][j] - ends[0][j], 0.1, 1);
    // Straight in the middle, easing to a stop at the old nail's side.
    const turn = half < 0.995 ? Math.sqrt(half ** -2 - 1) : 0;
    for (let x = 0; x < w; x++) {
      const t = ((x + 0.5) / w) * 2 - 1;
      const eased = t / Math.hypot(1, t * turn);
      const column = frontToColumn(clamp(middle + eased / 2, ends[0][j], ends[1][j]));
      sampleTexture(texture, (column - seen.left[j]) / (seen.right[j] - seen.left[j]), v, px);
      for (let c = 0; c < 3; c++) rgb[(y * w + x) * 3 + c] = px[c];
    }
  }
  return { width: w, height: h, rgb };
}

function sampleTexture({ width, height, data }: DesignTexture, u: number, v: number, px: number[]) {
  const x = clamp(u * width - 0.5, 0, width - 1.001);
  const y = clamp(v * height - 0.5, 0, height - 1.001);
  const [ix, iy] = [x | 0, y | 0];
  const [fx, fy] = [x - ix, y - iy];
  const k = (iy * width + ix) * 4;
  for (let c = 0; c < 3; c++)
    px[c] = (data[k + c] * (1 - fx) + data[k + 4 + c] * fx) * (1 - fy) + (data[k + width * 4 + c] * (1 - fx) + data[k + width * 4 + 4 + c] * fx) * fy;
}

/** The design redrawn for a nail whose length / width, seen from the front, is `aspect`. */
export function fitArtwork(texture: DesignTexture, aspect: number): FrontView | null {
  const { seen } = texture;
  if (!seen) return null;
  const wanted = Math.round(aspect * 40) / 40;
  const key = `${wanted}`;
  const known = fitted.get(texture) ?? new Map<string, FrontView>();
  fitted.set(texture, known);
  if (known.has(key)) return known.get(key)!;
  const front = fronts.get(texture) ?? frontOf(texture, seen);
  fronts.set(texture, front);
  const height = Math.max(8, Math.round(W * wanted));
  const { rgb } = retarget(front, W, height);
  const data = new Uint8ClampedArray(W * height * 4).fill(255);
  for (let k = 0; k < W * height; k++) data.set(rgb.subarray(k * 3, k * 3 + 3), k * 4);
  const view: FrontView = { width: W, height, data };
  known.set(key, view);
  return view;
}
