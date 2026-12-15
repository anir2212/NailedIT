/**
 * Fits a design from a long nail onto a shorter one. The whole picture gets
 * smaller by one number in both directions, measured as it looks from the
 * front, and the nail's own background carries on around it. Bands that cross
 * the nail, like a French tip, still reach both sides.
 */
import { completeMotif } from "./completeMotif";
import { clamp, rgbToLab } from "./geometry";
import { HALF_ARC } from "./nailSurface";
import type { DesignTexture } from "./nailTryOn";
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
  /** Colour of the finger beside the nail, as Lab. */
  skin?: number[];
}

/** A picture with see-through parts: colour times cover, then cover. */
interface Layer {
  width: number;
  height: number;
  data: Float32Array;
}

/** A pattern and where the nail's sides were in each of its rows. */
interface Pattern extends Layer {
  from: Float32Array;
  to: Float32Array;
}

interface Parts {
  ground: Layer;
  /** Faint texture of the background, such as soft veins: what to add to it. */
  detail: Pattern;
  /** Crosses the nail from side to side. */
  bands: Layer;
  /** Covers the tip from side to side with an uneven edge, such as icing dripping down. Its drips carry on. */
  drips: Pattern;
  /** Everything else. Has `PAD` extra columns on both sides. */
  picture: Layer;
  /** Middle of the picture across the nail, 0 to 1. */
  middle: number;
}

/** Front view of a design seen on a screen this wide. */
const W = 448;
const PAD = 200;

export interface FrontView {
  width: number;
  height: number;
  /** RGBA, as wide as the nail it is for. */
  data: Uint8ClampedArray;
}

const partsOf = new WeakMap<DesignTexture, Parts | Pattern>();
const fitted = new WeakMap<DesignTexture, Map<string, FrontView>>();

/** Position across the front view, 0 to 1, to column on the unrolled nail. */
const frontToColumn = (x: number) => (Math.asin(clamp((x * 2 - 1) * Math.sin(HALF_ARC), -1, 1)) / HALF_ARC + 1) / 2;
/** Column on the unrolled nail to position across its front view. */
export const columnToFront = (column: number) => (Math.sin((clamp(column, 0, 1) * 2 - 1) * HALF_ARC) / Math.sin(HALF_ARC) + 1) / 2;

const gap = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Bilinear read of a layer into `px`; nothing outside it. */
function read(layer: Layer, x: number, y: number, px: number[]) {
  const { width, height, data } = layer;
  px.fill(0);
  if (x < -0.5 || x > width - 0.5) return;
  const sx = clamp(x, 0, width - 1.001);
  const sy = clamp(y, 0, height - 1.001);
  const [ix, iy] = [sx | 0, sy | 0];
  const [fx, fy] = [sx - ix, sy - iy];
  const k = (iy * width + ix) * 4;
  for (let c = 0; c < 4; c++)
    px[c] = (data[k + c] * (1 - fx) + data[k + 4 + c] * fx) * (1 - fy) + (data[k + width * 4 + c] * (1 - fx) + data[k + width * 4 + 4 + c] * fx) * fy;
}

/** A bit of finger caught at the nail's edge: the hue of the skin next to it, often in shadow. */
function likeSkin(c: number[], skin: number[]): boolean {
  const strength = Math.hypot(c[1], c[2]);
  const turn = Math.abs(Math.atan2(c[2], c[1]) - Math.atan2(skin[2], skin[1]));
  return strength > 8 && turn < 0.5 && c[0] < skin[0] + 8 && c[0] > skin[0] - 30;
}

/** Folds a position back at both edges, so a pattern carries on without a seam. */
function carriedOn({ from, to, height }: Pattern, x: number, y: number): number {
  const row = clamp(Math.round(y), 0, height - 1);
  const width = to[row] - from[row];
  const at = Math.abs(x - from[row]) % (2 * width);
  return from[row] + (at > width ? 2 * width - at : at) - 0.5;
}

/** Whether a line across the nail bends at most once, give or take some wobble. */
function smooth(line: Int16Array): boolean {
  const from = Math.round(line.length * 0.1);
  const part = Array.from(line.subarray(from, line.length - from));
  let travelled = 0;
  const step = Math.max(1, Math.round(line.length / 56));
  for (let i = step; i < part.length; i += step) travelled += Math.abs(part[i] - part[i - step]);
  return travelled < 2 * (Math.max(...part) - Math.min(...part)) + line.length * 0.15;
}

/**
 * The background colour, as Lab: the commonest one, where the rim of the nail
 * (2 in `use`) counts extra, since a big motif fills the middle but the
 * background surrounds it, and the cuticle end (3) most, where base polish starts. Similar shades count together.
 */
function backgroundOf(lab: number[][], use: Uint8Array): number[] {
  const bins = new Map<string, { n: number; sum: number[] }>();
  for (let k = 0; k < lab.length; k += 3) {
    if (!use[k]) continue;
    const key = lab[k].map((v) => Math.round(v / 10)).join();
    const bin = bins.get(key) ?? { n: 0, sum: [0, 0, 0] };
    const weight = [0, 1, 3, 6][use[k]];
    bin.n += weight;
    lab[k].forEach((v, c) => (bin.sum[c] += v * weight));
    bins.set(key, bin);
  }
  const shades = [...bins.values()].map((b) => ({ n: b.n, c: b.sum.map((v) => v / b.n) }));
  const support = (c: number[]) => shades.reduce((sum, o) => sum + (gap(o.c, c) < 14 ? o.n : 0), 0);
  return shades.sort((a, b) => b.n - a.n).slice(0, 8).sort((a, b) => support(b.c) - support(a.c))[0].c;
}

/**
 * Takes out the slow change of the background towards the sides, where a nail
 * turns away from the light. Follows the background from column to column, so it
 * stops where paint of another colour begins.
 */
function levelSides(rgb: Float32Array, lab: number[][], common: number[], w: number, h: number) {
  const columnOf = (x: number, like: number[], within: number) => {
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = 0; y < h; y++) {
      const k = y * w + x;
      if (gap(lab[k], like) > within) continue;
      n++;
      for (let c = 0; c < 3; c++) sum[c] += rgb[k * 3 + c];
    }
    return n > h * 0.12 ? { n, rgb: sum.map((v) => v / n) } : null;
  };
  const toLab = (c: number[]): number[] => rgbToLab(c[0], c[1], c[2]);
  let start = -1;
  let most = 0;
  for (let x = Math.round(w * 0.15); x < w * 0.85; x++) {
    const n = columnOf(x, common, 12)?.n ?? 0;
    if (n > most) [most, start] = [n, x];
  }
  if (start < 0) return;
  const base = columnOf(start, common, 12)!.rgb;
  const gains = [0, 1, 2].map(() => new Float32Array(w).fill(1));
  for (const step of [-1, 1]) {
    let before = toLab(base);
    let gain = [1, 1, 1];
    for (let x = start; x >= 0 && x < w; x += step) {
      const here = columnOf(x, before, 9);
      if (here) {
        // Ease along, so speckles do not drag the colour away.
        before = toLab(here.rgb).map((v, c) => before[c] + 0.6 * (v - before[c]));
        gain = here.rgb.map((v, c) => clamp((base[c] + 4) / (v + 4), 0.6, 2.6));
      }
      gain.forEach((g, c) => (gains[c][x] = g));
    }
  }
  gains.forEach((line, c) => {
    const even = boxBlur(boxBlur(line, w, 1, 3), w, 1, 3);
    for (let k = 0; k < w * h; k++) rgb[k * 3 + c] = Math.min(255, rgb[k * 3 + c] * even[k % w]);
  });
}

/** Separates a design into background, bands and picture. All-over patterns, such as marble or colour blocks, come back in one piece. */
function separate(texture: DesignTexture, seen: SeenRows): Parts | Pattern {
  const w = W;
  const h = Math.max(32, Math.round(W * seen.aspect));
  const count = w * h;
  const rgb = new Float32Array(count * 3);
  const first = new Int16Array(h);
  const last = new Int16Array(h);
  const inside = new Uint8Array(count);
  for (let y = 0; y < h; y++) {
    const j = clamp(Math.round(((y + 0.5) / h) * seen.left.length - 0.5), 0, seen.left.length - 1);
    first[y] = clamp(Math.ceil(columnToFront(seen.from[j]) * w), 0, w - 2);
    last[y] = clamp(Math.floor(columnToFront(seen.to[j]) * w) - 1, first[y] + 1, w - 1);
    const ty = clamp(Math.floor(((y + 0.5) / h) * texture.height), 0, texture.height - 1);
    for (let x = 0; x < w; x++) {
      // Beside a narrow part of the nail, its edge colour carries on.
      const column = frontToColumn((clamp(x, first[y], last[y]) + 0.5) / w);
      const tx = clamp(((column - seen.left[j]) / (seen.right[j] - seen.left[j])) * texture.width - 0.5, 0, texture.width - 1.001);
      const a = (ty * texture.width + (tx | 0)) * 4;
      for (let c = 0; c < 3; c++) rgb[(y * w + x) * 3 + c] = texture.data[a + c] * (1 - tx + (tx | 0)) + texture.data[a + 4 + c] * (tx - (tx | 0));
      inside[y * w + x] = x < first[y] || x > last[y] ? 0 : Math.min(x - first[y], last[y] - x) < w * 0.07 || y < w * 0.07 ? 2 : 1;
      if (inside[y * w + x] && h - 1 - y < w * 0.07) inside[y * w + x] = 3;
    }
  }
  const toLab = () => Array.from({ length: count }, (_, k) => rgbToLab(rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2]));
  const raw = toLab();
  // Just inside the edge, where the paint still faces the camera.
  const steady = (line: Int16Array, by: number) => boxBlur(Float32Array.from(line, (v) => v + by), 1, h, Math.round(w * 0.05));
  const edges = { from: steady(first, w * 0.02), to: steady(last, -w * 0.02) };
  const whole: Pattern = { width: w, height: h, data: new Float32Array(count * 4), ...edges };
  for (let k = 0; k < count; k++) whole.data.set([rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2], 1], k * 4);
  // The evened copy only serves to tell background from paint; motifs keep the photo's colours.
  const photo = rgb.slice();
  levelSides(rgb, raw, backgroundOf(raw, inside), w, h);
  const lab = toLab();
  const common = backgroundOf(lab, inside);
  const isGround = Float32Array.from(lab, (l, k) => (inside[k] && gap(l, common) < 20 ? 1 : 0));
  const reach = Math.round(w * 0.1);
  const spread = (f: Float32Array) => boxBlur(boxBlur(f, w, h, reach), w, h, reach);
  const share = spread(isGround);
  const mean = [0, 1, 2].map((c) => isGround.reduce((sum, g, k) => sum + g * rgb[k * 3 + c], 0) / Math.max(1, isGround.reduce((a, b) => a + b, 0)));
  const near = [0, 1, 2].map((c) => spread(Float32Array.from(isGround, (g, k) => g * rgb[k * 3 + c])).map((v, k) => (v + 0.02 * mean[c]) / (share[k] + 0.02)));
  // Evened out, but as light and as coloured as the photo has it on the whole.
  const grounds = Math.max(1, isGround.reduce((a, b) => a + b, 0));
  const tone = [0, 1, 2].map((c) => (isGround.reduce((sum, g, k) => sum + g * photo[k * 3 + c], 0) / grounds + 1) / (mean[c] + 1));
  const off = Float32Array.from(lab, (l, k) => gap(l, rgbToLab(near[0][k], near[1][k], near[2][k])));

  const rim = Math.round(w * 0.01);
  let plain = 0;
  let between = 0;
  let painted = 0;
  const sides = [0, 0];
  for (let y = 0; y < h; y++) {
    if (off[y * w + first[y] + rim] < 14) sides[0] += 1 / h;
    if (off[y * w + last[y] - rim] < 14) sides[1] += 1 / h;
    for (let x = first[y]; x <= last[y]; x++) {
      const v = off[y * w + x];
      if (v < 7) plain++;
      else if (v < 20) between++;
      else painted++;
    }
  }
  const all = plain + between + painted;
  debug.log?.(`plain ${(plain / all).toFixed(2)} between ${(between / all).toFixed(2)} painted ${(painted / all).toFixed(2)} sides ${sides.map((v) => v.toFixed(2))}`);
  // The background has to reach both sides, because that is where it will carry on.
  // Colour blocks do not have one, unless so little is painted that it must be. Veins of marble fade into what is around them,
  // where motifs stand out.
  if (plain < all * 0.15 || (Math.min(...sides) < 0.12 && painted > all * 0.3) || (plain < all * 0.5 && between > painted * 1.6)) return whole;

  const cover = off.map((v) => clamp((v - 8) / 12, 0, 1));
  // Touching parts of the cover, to tell bands from pictures.
  const owner = new Int16Array(count).fill(-1);
  const band: boolean[] = [];
  const drip: boolean[] = [];
  const skin: boolean[] = [];
  for (let start = 0; start < count; start++) {
    if (owner[start] >= 0 || cover[start] < 0.5) continue;
    const id = band.length;
    const queue = [start];
    const tall = new Float32Array(w);
    const colour = [0, 0, 0];
    let size = 0;
    let atRim = false;
    const ends = [new Uint8Array(w), new Uint8Array(w)];
    const upper = new Int16Array(w).fill(h);
    const lower = new Int16Array(w).fill(-1);
    owner[start] = id;
    while (queue.length) {
      const k = queue.pop()!;
      const x = k % w;
      tall[x]++;
      size++;
      atRim ||= inside[k] > 0 && (x - first[(k / w) | 0] < rim || last[(k / w) | 0] - x < rim || k < w * rim || k >= count - w * rim);
      lab[k].forEach((v, c) => (colour[c] += v));
      upper[x] = Math.min(upper[x], (k / w) | 0);
      lower[x] = Math.max(lower[x], (k / w) | 0);
      if (k < w * rim * 2) ends[0][x] = 1;
      if (k >= count - w * rim * 2) ends[1][x] = 1;
      for (const n of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]) {
        if (n < 0 || n >= count || owner[n] >= 0 || cover[n] < 0.5) continue;
        owner[n] = id;
        queue.push(n);
      }
    }
    skin.push(atRim && size < count * 0.012 && !!seen.skin && likeSkin(colour.map((v) => v / size), seen.skin));
    const sorted = Array.from(tall).sort((a, b) => a - b);
    const [low, mid, high] = [0.1, 0.5, 0.9].map((q) => sorted[Math.floor(w * q)]);
    const reached = ends.map((end) => end.reduce((a, b) => a + b, 0) / w);
    // A lot of paint covering both ends is not a motif on a background.
    if (Math.min(...reached) > 0.7 && tall.reduce((a, b) => a + b, 0) > count * 0.25) return whole;
    const atEnd = Math.max(...reached) > 0.4;
    // A line or stripe is about as thick all the way across; a tip also covers
    // the whole end. Both have smooth edges, where petals and leaves go in and out.
    const even = mid < w * 0.12 ? high < low * 3.5 + w * 0.013 : atEnd ? true : high < low * 1.3;
    const solid = tall.filter((v, x) => v > 0.85 * (lower[x] - upper[x] + 1)).length > w * 0.8;
    band.push(low > 0 && even && solid && smooth(upper) && smooth(lower));
    // Icing is thick everywhere along the end it runs down from, unlike a motif that touches it.
    const hangs = (from: (x: number) => number) => tall.filter((_, x) => from(x) < w * 0.03).length > w * 0.9;
    const runs = hangs((x) => upper[x]) || hangs((x) => h - 1 - lower[x]);
    // It is also one colour, give or take light and shade. Flowers and fruit are not.
    const hue = [colour[1] / size, colour[2] / size];
    let alike = 0;
    for (let k = 0; k < count; k++) if (owner[k] === id && Math.hypot(lab[k][1] - hue[0], lab[k][2] - hue[1]) < 18) alike++;
    drip.push(!band[id] && alike > size * 0.85 && runs && low > w * 0.15 && Math.max(...reached) > 0.85);
  }

  // A reflection on icing looks like a hole in it. Small gaps closed in by one drip are filled.
  const filled = new Int32Array(count).fill(-1);
  const looked = new Uint8Array(count);
  for (let start = 0; start < count; start++) {
    if (looked[start] || cover[start] >= 0.5 || !drip.some(Boolean)) continue;
    const gapHere = [start];
    looked[start] = 1;
    let around = -1;
    let closed = true;
    for (let i = 0; i < gapHere.length; i++) {
      const k = gapHere[i];
      const x = k % w;
      if (x < w * 0.01 || x > w * 0.99 || k < w || k >= count - w) closed = false;
      for (const n of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]) {
        if (n < 0 || n >= count) continue;
        if (cover[n] >= 0.5) {
          if (around >= 0 && around !== owner[n]) closed = false;
          around = owner[n];
        } else if (!looked[n]) {
          looked[n] = 1;
          gapHere.push(n);
        }
      }
    }
    if (!closed || around < 0 || !drip[around] || gapHere.length > count * 0.02) continue;
    // A little past the gap, where the reflection fades into the icing.
    let rimOf = gapHere;
    for (let grow = 0; grow <= w * 0.03; grow++) {
      for (const k of rimOf) filled[k] = around;
      rimOf = rimOf.flatMap((k) => [k - 1, k + 1, k - w, k + w]).filter((k) => k >= 0 && k < count && filled[k] < 0);
    }
  }
  const inDrip = drip.map((is, id) => {
    const sum = [0, 0, 0, 0];
    if (is) for (let k = 0; k < count; k++) if (owner[k] === id && cover[k] > 0.95) for (let c = 0; c < 4; c++) sum[c] += c < 3 ? photo[k * 3 + c] : 1;
    return sum.map((v) => v / Math.max(1, sum[3]));
  });

  const layer = (width: number): Layer => ({ width, height: h, data: new Float32Array(width * h * 4) });
  const ground = layer(w);
  const detail: Pattern = { ...layer(w), ...edges };
  const bands = layer(w);
  const drips: Pattern = { ...layer(w), ...edges };
  // The soft rim of a motif is not texture of the background.
  const halo = Math.max(2, Math.round(w * 0.02));
  const beside = boxBlur(boxBlur(cover, w, h, halo), w, h, halo);
  const picture = layer(w + 2 * PAD);
  const put = (to: Layer, x: number, y: number, from: number, amount: number) => {
    const at = (y * to.width + x) * 4;
    for (let c = 0; c < 3; c++) to.data[at + c] = photo[from * 3 + c] * amount;
    to.data[at + 3] = amount;
  };
  let left = w;
  let right = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      ground.data.set([near[0][k] * tone[0], near[1][k] * tone[1], near[2][k] * tone[2], 1], k * 4);
      if (inside[k]) for (let c = 0; c < 3; c++) detail.data[k * 4 + c] = (rgb[k * 3 + c] - near[c][k]) * clamp(1.15 - beside[k] * 8, 0, 1);
      if (filled[k] >= 0) {
        const mean = inDrip[filled[k]];
        for (let c = 0; c < 3; c++) drips.data[k * 4 + c] = mean[c];
        drips.data[k * 4 + 3] = 1;
        continue;
      }
      if (!cover[k]) continue;
      // Soft edge pixels go with the part they touch.
      let id = owner[k];
      for (let r = 1; id < 0 && r <= rim * 1.5; r++) for (const n of [x >= r ? k - r : -1, x + r < w ? k + r : -1, k - r * w, k + r * w]) if (id < 0 && n >= 0 && n < count) id = owner[n];
      if (id >= 0 && skin[id]) continue;
      if (id >= 0 && band[id]) put(bands, x, y, k, cover[k]);
      else if (id >= 0 && drip[id]) put(drips, x, y, k, cover[k]);
      else if (inside[k]) {
        put(picture, x + PAD, y, k, cover[k]);
        if (id >= 0) [left, right] = [Math.min(left, x), Math.max(right, x + 1)];
      }
    }

  // Where the old nail's side cut through a motif there is now room beside it.
  // Right at the side, paint is in shadow or mixed with skin, so it is not copied.
  const trusted = Math.round(w * 0.03);
  const isPicture = Uint8Array.from(owner, (id) => (id < 0 || !(band[id] || drip[id] || skin[id]) ? 1 : 0));
  const motifCover = cover.map((v, k) => (isPicture[k] ? v : 0));
  const motifLab = new Float32Array(count * 3);
  for (let k = 0; k < count; k++) for (let c = 0; c < 3; c++) motifLab[k * 3 + c] = common[c] + motifCover[k] * (lab[k][c] - common[c]);
  const cutPicture = { width: w, height: h, lab: motifLab, cover: motifCover, first: first.map((v) => v + trusted), last: last.map((v) => v - trusted) };
  const done: { x: number; y: number; radius: number }[] = [];
  const within = (x: number, y: number) => done.some((m) => Math.hypot(x - m.x, y - m.y) < m.radius * 1.12);
  const sideOf = (side: number) => {
    const edge = (y: number) => (side ? last[y] - 2 : first[y] + 2);
    const on = (y: number) => {
      const k = y * w + edge(y);
      return y < h && cover[k] > 0.5 && !(owner[k] >= 0 && (band[owner[k]] || drip[owner[k]] || skin[owner[k]]));
    };
    return { edge, on };
  };
  for (const side of [0, 1]) {
    const { edge, on } = sideOf(side);
    // Petals meet the side one by one, so a motif's cuts are looked at together.
    for (let top = 0; top < h; top++) {
      if (!on(top) || within(edge(top), top)) continue;
      let bottom = top;
      for (let y = top; y < h && y - bottom < w * 0.06; y++) if (on(y)) bottom = y;
      const cutThrough = new Set<number>();
      for (let y = top; y <= bottom; y++) if (on(y)) cutThrough.add(owner[y * w + edge(y)]);
      const own = Uint8Array.from(owner, (id) => (id >= 0 && cutThrough.has(id) ? 1 : 0));
      const motif = bottom - top > w * 0.04 ? completeMotif({ ...cutPicture, own }, { side: side as 0 | 1, top, bottom }) : null;
      debug.log?.(`cut side ${side} ${top}-${bottom} of ${h}: ${motif ? `middle ${motif.x | 0},${motif.y | 0} radius ${motif.radius | 0}` : "no match"}`);
      if (motif) {
        done.push(motif);
        const { x: cx, y: cy, radius } = motif;
        for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(h, cy + radius); y++)
          for (let x = Math.max(-PAD, Math.floor(cx - radius)); x < Math.min(w + PAD, cx + radius); x++) {
            // 0 where the photo is sure, 1 past the old side.
            const past = clamp(Math.max(cutPicture.first[y] - x, x - cutPicture.last[y]) / (trusted * 0.6), 0, 1);
            const from = past > 0 && Math.hypot(x - cx, y - cy) < radius ? motif.source(x, y) : null;
            if (!from) continue;
            const k = Math.floor(from.y) * w + Math.floor(from.x);
            const a = (y * picture.width + x + PAD) * 4;
            for (let c = 0; c < 3; c++) picture.data[a + c] = picture.data[a + c] * (1 - past) + photo[k * 3 + c] * motifCover[k] * past;
            picture.data[a + 3] = picture.data[a + 3] * (1 - past) + motifCover[k] * past;
          }
        [left, right] = [Math.max(0, Math.min(left, cx - radius)), Math.min(w, Math.max(right, cx + radius))];
      }
      top = bottom;
    }
  }
  for (const side of [0, 1]) {
    const { edge, on } = sideOf(side);
    // What matches nothing gets a rounded end.
    const open = (y: number) => y < h && on(y) && !within(edge(y), y);
    for (let top = 0; top < h; top++) {
      if (!open(top)) continue;
      let bottom = top;
      while (open(bottom + 1) && gap(lab[bottom * w + edge(bottom)], lab[(bottom + 1) * w + edge(bottom + 1)]) < 30) bottom++;
      const centre = (top + bottom) / 2;
      const half = (bottom - top + 1) / 2;
      const depth = Math.min(half * 0.8, w * 0.17);
      const clean = (y: number) => {
        const k = y * w + edge(y);
        const inner = k + (side ? -trusted : trusted);
        return motifCover[inner] > 0.8 ? inner : k;
      };
      for (let y = top; y <= bottom; y++)
        for (let d = 0; d <= trusted; d++) {
          const k = y * w + edge(y) + (side ? -d : d);
          if (clean(y) !== y * w + edge(y) && motifCover[k] > 0.5) put(picture, (k % w) + PAD, y, clean(y), motifCover[k]);
        }
      for (let y = top; y <= bottom; y++)
        for (let d = 1; d <= depth + 1; d++) {
          const room = half * Math.sqrt(Math.max(0, 1 - (d / (depth + 1)) ** 2));
          const amount = clamp(room - Math.abs(y - centre) + 0.5, 0, 1);
          const from = clamp(Math.round(centre + ((y - centre) * half) / Math.max(1, room)), top, bottom);
          const x = edge(y) + (side ? d : -d) + PAD;
          if (amount > 0 && x >= 0 && x < picture.width) put(picture, x, y, clean(from), amount);
        }
      top = bottom;
    }
  }
  return { ground, detail, bands, drips, picture, middle: right > left ? (left + right) / 2 / w : 0.5 };
}

/** Set by tests to see why a design was or was not separated. */
export const debug: { log?: (line: string) => void } = {};

/**
 * The design redrawn for a nail whose length / width, seen from the front, is
 * `aspect`. Null when it fits already. An all-over pattern carries on past its
 * old sides, as it has no background to show around it.
 */
export function fitArtwork(texture: DesignTexture, aspect: number): FrontView | null {
  const { seen } = texture;
  if (!seen) return null;
  const wanted = Math.round(aspect * 40) / 40;
  const scale = wanted / seen.aspect;
  if (scale > 0.95) return null;
  const key = `${wanted}`;
  const known = fitted.get(texture) ?? new Map<string, FrontView>();
  fitted.set(texture, known);
  if (known.has(key)) return known.get(key)!;
  if (!partsOf.has(texture)) partsOf.set(texture, separate(texture, seen));
  const parts = partsOf.get(texture)!;
  const height = Math.max(8, Math.round(W * wanted));
  const data = new Uint8ClampedArray(W * height * 4);
  const px = [0, 0, 0, 0];
  const whole = "data" in parts ? parts : null;
  const tall = whole ? whole.height : (parts as Parts).ground.height;
  // A turned nail shows its picture off to one side, so the picture goes back
  // to the middle. Otherwise it only drifts there as far as the new room allows.
  const spare = (1 - scale) / 2;
  const offset = whole ? 0 : ((parts as Parts).middle - 0.5) * scale;
  const shift = texture.turned ? -offset : -clamp(offset, -spare, spare);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < W; x++) {
      const sy = ((y + 0.5) / height) * tall - 0.5;
      const sx = (0.5 + ((x + 0.5) / W - 0.5 - shift) / scale) * W;
      let colour: number[];
      if (whole) {
        read(whole, carriedOn(whole, sx, sy), sy, px);
        colour = px.slice(0, 3);
      } else {
        const { ground, detail, bands, drips, picture } = parts as Parts;
        read(ground, x, sy, px);
        colour = px.slice(0, 3);
        read(detail, carriedOn(detail, sx, sy), sy, px);
        for (let c = 0; c < 3; c++) colour[c] += px[c];
        read(bands, x, sy, px);
        for (let c = 0; c < 3; c++) colour[c] = colour[c] * (1 - px[3]) + px[c];
        read(drips, carriedOn(drips, sx, sy), sy, px);
        for (let c = 0; c < 3; c++) colour[c] = colour[c] * (1 - px[3]) + px[c];
        read(picture, sx - 0.5 + PAD, sy, px);
        for (let c = 0; c < 3; c++) colour[c] = colour[c] * (1 - px[3]) + px[c];
      }
      data.set([colour[0], colour[1], colour[2], 255], (y * W + x) * 4);
    }
  const view: FrontView = { width: W, height, data };
  known.set(key, view);
  return view;
}
