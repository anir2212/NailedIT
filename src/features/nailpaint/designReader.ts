/**
 * Turns a flattened photo of a painted nail into something clean enough to wear,
 * without a generative model. Each nail is handled by what is on it:
 *
 *  - "plain": one colour. Its colour and glitter are measured, then rebuilt.
 *  - "artwork": anything else. The photographed paint is kept, its reflections
 *    and side shading are taken off, and its edges are made crisp.
 *
 * Redrawing artwork as flat shapes was tried and dropped: it only suited bold
 * colour blocks and lost fine line work.
 *
 * All sizes are in texture pixels, where the nail is always the same width.
 */
import { clamp, luminance, rgbToLab } from "./geometry";
import type { DesignTexture, Glitter } from "./nailTryOn";
import { boxBlur } from "./swatch";

export type DesignKind = "plain" | "artwork";

export interface FlatNail extends DesignTexture {
  /** 1 where the pixel really shows the nail, 0 where it was filled in. */
  valid: Uint8Array;
}

/**
 * How a design is read off a photo. One switch, off by default.
 *
 * `designReaderV2` turns on the experimental reader of 18 Dec: window
 * reflections taken off row by row (`findLanes`), a stricter test for plain
 * nails so French tips and stripes stay, shade evened out in linear light
 * against the lit side of the nail, and (in fitArtwork) the read part of a
 * design put back where it was instead of stretched over the whole nail.
 * Left off, designs are read exactly as by the 17 Dec reader (b6962be1).
 */
export interface ReaderOptions {
  /** Experimental reader. Off unless asked for. */
  designReaderV2?: boolean;
}

type Lab = [number, number, number];

const quantile = (values: ArrayLike<number>, q: number) => {
  const sorted = Float32Array.from(values).sort();
  return sorted[clamp(Math.floor(sorted.length * q), 0, sorted.length - 1)] ?? 0;
};

/** Picture values (0 to 255) to amounts of light, and back. Light scales these, not the picture's numbers. */
const toLight = (v: number) => (v <= 10.31 ? v / 12.92 : 255 * ((v / 255 + 0.055) / 1.055) ** 2.4);
const fromLight = (v: number) => (v <= 0.798 ? Math.max(0, v) * 12.92 : 255 * (1.055 * (v / 255) ** (1 / 2.4) - 0.055));
/** Amount of light (CIE Y, 0 to 1) of a lightness L*. */
const lightOf = (l: number) => (l > 8 ? ((l + 16) / 116) ** 3 : l / 903.3);

/**
 * Paint shows its own colour where it faces the light; towards the sides it
 * curves into shade. The light a column gets is judged against this share of
 * the columns, so the brightest tenth (where a soft sheen may lie) does not set it.
 */
const LIT = 0.9;

/**
 * Light falling on each column, as a multiple of what the same paint gets on
 * the rest of the nail, smoothed. `paint` gives each pixel's paint, or -1 to
 * leave it out; `typical` the usual lightness of each paint.
 *
 * Light falls alike on every paint, while a paint can also shade from one
 * colour to another by itself. Where paints disagree, the one that changes
 * least is believed, so a painted gradient is not taken for shade.
 */
function columnLight(lab: Lab[], paint: (k: number) => number, typical: number[], w: number, h: number): Float32Array {
  const count = w * h;
  const profile = new Float32Array(w);
  const ratios: number[][] = typical.map(() => []);
  for (let x = 0; x < w; x++) {
    ratios.forEach((list) => (list.length = 0));
    for (let k = x; k < count; k += w) {
      const p = paint(k);
      if (p >= 0 && typical[p] > 12) ratios[p].push(lightOf(lab[k][0]) / lightOf(typical[p]));
    }
    const each = ratios.filter((list) => list.length > h * 0.1).map((list) => Math.max(0.05, quantile(list, 0.5)));
    profile[x] = each.length ? each.reduce((best, v) => (Math.abs(Math.log(v)) < Math.abs(Math.log(best)) ? v : best)) : NaN;
  }
  // Columns with too little to go by follow their neighbours.
  const known = profile.findIndex((v) => !Number.isNaN(v));
  for (let x = 0; x < w; x++) if (Number.isNaN(profile[x])) profile[x] = x && !Number.isNaN(profile[x - 1]) ? profile[x - 1] : known >= 0 ? profile[known] : 1;
  // Light changes slowly across the nail; a dip a few columns wide is paint, such as a line along it.
  const steady = profile.map((_, x) => quantile(profile.slice(Math.max(0, x - 10), x + 11), 0.5));
  return boxBlur(boxBlur(steady, w, 1, 9), w, 1, 9);
}

/** `channels` at pixel `k` given `gain` times the light, as far as it goes before a channel runs out, so the hue stays. */
function brighten(channels: Float32Array[], k: number, gain: number) {
  const light = channels.map((channel) => toLight(channel[k]));
  const room = 255 / Math.max(1e-3, ...light);
  const g = gain > 1 ? Math.min(gain, Math.max(1, room)) : gain;
  channels.forEach((channel, c) => (channel[k] = fromLight(light[c] * g)));
}
const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Spreads values from known pixels to their nearest unknown neighbours. */
function spread(known: Uint8Array, w: number, h: number, copy: (from: number, to: number) => void) {
  const seen = Uint8Array.from(known);
  let front: number[] = [];
  for (let k = 0; k < w * h; k++) if (seen[k]) front.push(k);
  while (front.length) {
    const next: number[] = [];
    for (const k of front) {
      const x = k % w;
      for (const n of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]) {
        if (n < 0 || n >= w * h || seen[n]) continue;
        seen[n] = 1;
        copy(k, n);
        next.push(n);
      }
    }
    front = next;
  }
}

/** Common colours, most frequent first, at least `gap` apart. */
function findPalette(lab: Lab[], weight: Float32Array, gap: number, smallest: number): Lab[] {
  const bins = new Map<string, { n: number; sum: Lab }>();
  let total = 0;
  lab.forEach((c, k) => {
    if (!weight[k]) return;
    const key = c.map((v) => Math.round(v / 7)).join();
    const bin = bins.get(key) ?? { n: 0, sum: [0, 0, 0] as Lab };
    bin.n += weight[k];
    c.forEach((v, i) => (bin.sum[i] += v * weight[k]));
    bins.set(key, bin);
    total += weight[k];
  });
  let rest = [...bins.values()].map((b) => ({ n: b.n, c: b.sum.map((v) => v / b.n) as Lab }));
  const palette: Lab[] = [];
  while (rest.length && palette.length < 10) {
    // Support from neighbouring bins, so a colour split across two bins still counts.
    const score = (b: { c: Lab }) => rest.reduce((sum, o) => sum + (apart(o.c, b.c) < gap * 0.7 ? o.n : 0), 0);
    const ranked = rest.map((b) => ({ b, s: score(b) })).sort((x, y) => y.s - x.s);
    if (ranked[0].s < total * smallest) break;
    const near = rest.filter((o) => apart(o.c, ranked[0].b.c) < gap * 0.7);
    const n = near.reduce((sum, o) => sum + o.n, 0);
    palette.push([0, 1, 2].map((i) => near.reduce((sum, o) => sum + o.c[i] * o.n, 0) / n) as Lab);
    rest = rest.filter((o) => apart(o.c, ranked[0].b.c) >= gap);
  }
  return palette;
}

interface Patch {
  label: number;
  pixels: number[];
  /** Shared border length with each neighbouring label. */
  border: Map<number, number>;
  perimeter: number;
  width: number;
  height: number;
}

function findPatches(labels: Int8Array, w: number, h: number): Patch[] {
  const seen = new Uint8Array(w * h);
  const patches: Patch[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start]) continue;
    const label = labels[start];
    const pixels = [start];
    const border = new Map<number, number>();
    let perimeter = 0;
    let [x0, x1, y0, y1] = [w, 0, h, 0];
    seen[start] = 1;
    for (let i = 0; i < pixels.length; i++) {
      const k = pixels[i];
      const x = k % w;
      const y = (k / w) | 0;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const n of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]) {
        if (n < 0 || n >= w * h) continue;
        if (labels[n] === label) {
          if (!seen[n]) {
            seen[n] = 1;
            pixels.push(n);
          }
        } else {
          border.set(labels[n], (border.get(labels[n]) ?? 0) + 1);
          perimeter++;
        }
      }
    }
    patches.push({ label, pixels, border, perimeter, width: x1 - x0 + 1, height: y1 - y0 + 1 });
  }
  return patches;
}

/** How far `c` is from being `base` with white light on top; null if it is not lighter. Both in RGB. */
function whitened(c: number[], base: number[]): number | null {
  const room = base.map((v) => 255 - v);
  const t = room.reduce((sum, r, i) => sum + r * (c[i] - base[i]), 0) / Math.max(1, room.reduce((sum, r) => sum + r * r, 0));
  if (t < 0.06) return null;
  const lit = base.map((v, i) => v + Math.min(1, t) * room[i]);
  return apart(rgbToLab(c[0], c[1], c[2]), rgbToLab(lit[0], lit[1], lit[2]));
}

/** White paint on a colour looks like that colour under this much white light, or more. */
const OPAQUE = 0.85;

/** How much white light lies over `base` to make `c`: 0 none, 1 all white. Both in RGB. */
function veilOver(c: number[], base: number[]): number {
  const room = base.map((v) => 255 - v);
  return room.reduce((sum, r, i) => sum + r * (c[i] - base[i]), 0) / Math.max(1, room.reduce((sum, r) => sum + r * r, 0));
}

/**
 * A window or lamp reflected in the polish: a long, narrow band running down
 * the nail, lighter than the paint on both sides and tinted by it. It runs
 * across whatever is painted there, so it is looked for row by row rather than
 * as one patch of colour, and white paint elsewhere on the nail does not hide
 * it. Its pixels are painted over with the paint beside them, in place, and
 * returned as a mask.
 *
 * Paint is opaque, so pixels that are nearly white are never taken. A band
 * that reaches both ends of the nail, is as thin as a brush line, or runs
 * beside white paint is left alone too.
 */
function findLanes(channels: Float32Array[], lab: Lab[], labels: Int8Array, w: number, h: number): Uint8Array {
  const count = w * h;
  const cleared = new Uint8Array(count);
  const rgbAt = (k: number) => [channels[0][k], channels[1][k], channels[2][k]];
  const scaled = (r: number) => Math.max(2, Math.round((r * w) / 192));
  const reaches = [4, 7, 10, 14, 19].map(scaled);
  /** Lighter than the paint either side, and that paint still shows through. */
  const veiled = new Uint8Array(count);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      for (const r of reaches) {
        if (x - r < 0 || x + r >= w) break;
        if (lab[k][0] < Math.max(lab[k - r][0], lab[k + r][0]) + 10) continue;
        const through = [k - r, k + r].some((n) => {
          const tint = whitened(rgbAt(k), rgbAt(n));
          return tint !== null && tint < 10 + 0.09 * Math.hypot(lab[n][1], lab[n][2]) && veilOver(rgbAt(k), rgbAt(n)) < OPAQUE;
        });
        if (!through) continue;
        veiled[k] = 1;
        break;
      }
    }
  // Pieces that are narrow in every row. A reflection follows the nail, but the
  // texture stretches each row to the nail's width, so it bends where the nail tapers.
  const pieces = findPatches(Int8Array.from(veiled), w, h).flatMap((p) => {
    if (p.label !== 1 || p.pixels.length <= 12) return [];
    const runs = new Map<number, [number, number]>();
    for (const k of p.pixels) {
      const [x, y] = [k % w, (k / w) | 0];
      const run = runs.get(y);
      runs.set(y, run ? [Math.min(run[0], x), Math.max(run[1], x)] : [x, x]);
    }
    if ([...runs.values()].some(([a, b]) => b - a > w * 0.12)) return [];
    const ys = [...runs.keys()].sort((a, b) => a - b);
    const middle = (y: number) => (runs.get(y)![0] + runs.get(y)![1]) / 2;
    return [{ pixels: p.pixels, y0: ys[0], y1: ys[ys.length - 1], top: middle(ys[0]), bottom: middle(ys[ys.length - 1]) }];
  });
  // A band broken where it crosses paint it does not show on is still one band.
  pieces.sort((a, b) => a.y0 - b.y0);
  const used = new Uint8Array(pieces.length);
  pieces.forEach((piece, i) => {
    if (used[i]) return;
    used[i] = 1;
    const band = [piece];
    let last = piece;
    for (let j = i + 1; j < pieces.length; j++) {
      const next = pieces[j];
      if (used[j] || next.y0 < last.y1 - h * 0.02 || next.y0 - last.y1 > h * 0.25 || Math.abs(next.top - last.bottom) > w * 0.05) continue;
      used[j] = 1;
      band.push(next);
      last = next;
    }
    const pixels = band.flatMap((p) => p.pixels);
    const ys = pixels.map((k) => (k / w) | 0);
    const [y0, y1] = [band[0].y0, last.y1];
    const rows = new Set(ys).size;
    const long = y1 - y0 + 1 >= h * 0.3 && rows >= (y1 - y0 + 1) * 0.45;
    const breadth = pixels.length / rows;
    const endToEnd = y0 < h * 0.03 && y1 > h * 0.97;
    // Along the nail, give or take the bend.
    const along = Math.abs(last.bottom - band[0].top) < w * 0.35;
    if (!long || !along || breadth < w * 0.025 || breadth > w * 0.1 || endToEnd) return;
    // The band's edges, row by row, steadied so rows where it crossed white paint follow the rest.
    const reach = Math.max(2, Math.round(h * 0.015));
    const edges = [0, 1].map((side) => {
      const found = new Float32Array(h).fill(NaN);
      for (const k of pixels) {
        const [x, y] = [k % w, (k / w) | 0];
        found[y] = Number.isNaN(found[y]) ? x : side ? Math.max(found[y], x) : Math.min(found[y], x);
      }
      return Float32Array.from(found, (_, y) => {
        const near = Array.from(found.slice(Math.max(y0, y - reach * 4), Math.min(y1, y + reach * 4) + 1)).filter((v) => !Number.isNaN(v));
        return near.length ? quantile(near, side ? 0.75 : 0.25) : NaN;
      });
    });
    const step = scaled(4);
    /** How well `c` is the paint at `n` under white light; Infinity when it cannot be. */
    const under = (k: number, n: number) => {
      const [c, base] = [rgbAt(k), rgbAt(n)];
      const t = veilOver(c, base);
      if (t < -0.05 || t >= OPAQUE) return Infinity;
      const lit = base.map((v) => v + clamp(t, 0, 1) * (255 - v));
      return apart(lab[k], rgbToLab(lit[0], lit[1], lit[2]));
    };
    // A reflection fades out at its ends, past where it was found.
    const lines: { y: number; a: number; b: number; sides: number[] }[] = [];
    for (let y = Math.max(0, y0 - reach * 2); y <= Math.min(h - 1, y1 + reach * 2); y++) {
      const at = clamp(y, y0, y1);
      const [a, b] = [Math.round(edges[0][at]), Math.round(edges[1][at])];
      if (Number.isNaN(a) || Number.isNaN(b)) continue;
      // On each side, the darkest of a few pixels just clear of the band: its glow can reach past the edge.
      const sides = [-1, 1].flatMap((dir) => {
        const options = [0, 1, 2, 3].map((d) => (dir < 0 ? a - step - d : b + step + d)).filter((i) => i >= 0 && i < w).map((i) => y * w + i);
        return options.length ? [options.reduce((best, n) => (lab[n][0] < lab[best][0] ? n : best))] : [];
      });
      if (sides.length) lines.push({ y, a, b, sides });
    }
    // Where the band runs along or through white paint, shaded white and a reflection
    // look alike, so it is safer to leave the whole band than to cut into the paint.
    const white = (n: number) => lab[n][0] > 82 && Math.hypot(lab[n][1], lab[n][2]) < 14;
    if (lines.filter(({ sides }) => sides.some(white) && !sides.every(white)).length > lines.length * 0.08) return;
    for (const { y, a, b, sides } of lines)
      // The band's soft rim goes with it.
      for (let x = Math.max(0, a - 2); x <= Math.min(w - 1, b + 2); x++) {
        const k = y * w + x;
        const paint = sides.reduce((best, n) => (under(k, n) < under(k, best) ? n : best), sides[0]);
        if (under(k, paint) > 12 + 0.12 * Math.hypot(lab[paint][1], lab[paint][2])) continue;
        for (let c = 0; c < 3; c++) channels[c][k] = channels[c][paint];
        labels[k] = labels[paint];
        lab[k] = lab[paint];
        cleared[k] = 1;
      }
  });
  return cleared;
}

/** Same paint in shade: darker, with no more colour than before. */
const shaded = (c: Lab, base: Lab) => {
  const t = clamp(c[0] / Math.max(1, base[0]), 0, 1);
  return Math.hypot(c[1] - base[1] * t, c[2] - base[2] * t);
};

export interface Reading {
  kind: DesignKind;
  texture: DesignTexture;
  /** Share of the nail that was under a reflection. */
  lit: number;
}

export function readDesign(flat: FlatNail, options: ReaderOptions = {}): Reading {
  const v2 = options.designReaderV2 === true;
  const { width: w, height: h, valid } = flat;
  const count = w * h;
  const data = new Uint8ClampedArray(flat.data);
  spread(valid, w, h, (from, to) => data.copyWithin(to * 4, from * 4, from * 4 + 3));
  const channels = [0, 1, 2].map((c) => Float32Array.from({ length: count }, (_, k) => data[k * 4 + c]));
  const lab = Array.from({ length: count }, (_, k): Lab => rgbToLab(data[k * 4], data[k * 4 + 1], data[k * 4 + 2]));

  // Pixels on an edge are mixtures, so they say little about which colours exist.
  const change = Float32Array.from({ length: count }, (_, k) => {
    const x = k % w;
    return Math.max(
      apart(lab[k - Math.min(x, 2)], lab[k + Math.min(w - 1 - x, 2)]),
      apart(lab[Math.max(k - 2 * w, x)], lab[Math.min(k + 2 * w, count - w + x)]),
    );
  });
  const weight = Float32Array.from({ length: count }, (_, k) => (valid[k] ? 1 / (1 + (change[k] / 7) ** 2) : 0));
  const palette = findPalette(lab, weight, 17, 0.004);
  if (palette.length === 0) return { kind: "artwork", texture: crispen(channels, w, h, flat.aspect), lit: 0 };

  const costs = palette.map((p) => boxBlur(Float32Array.from(lab, (c) => Math.min(45, apart(c, p))), w, h, 1));
  const labels = new Int8Array(count);
  for (let k = 0; k < count; k++) for (let i = 1; i < palette.length; i++) if (costs[i][k] < costs[labels[k]][k]) labels[k] = i;

  const rgb = palette.map((p, label) => {
    const own: number[] = [];
    for (let k = 0; k < count; k++) if (labels[k] === label && apart(lab[k], p) < 12) own.push(k);
    return channels.map((channel) => quantile(own.map((k) => channel[k]), 0.5));
  });

  // Edge strength between two pixels either side of a border: 1 = a clean painted edge.
  const REACH = 5;
  const crispness = (patch: Patch, other: number): number => {
    const steps: number[] = [];
    const full = apart(palette[patch.label], palette[other]);
    for (const k of patch.pixels) {
      const x = k % w;
      const y = (k / w) | 0;
      if (x < REACH || x >= w - REACH || y < REACH || y >= h - REACH) continue;
      for (const d of [1, -1, w, -w])
        if (labels[k + d] === other) steps.push(Math.min(1, apart(lab[k + d * (REACH - 2)], lab[k - d * 2]) / full));
    }
    return steps.length ? quantile(steps, 0.5) : 0;
  };

  /** Pixels that were covered by a reflection. */
  const glare = new Uint8Array(count);
  // Experimental reader only: reflections running down the nail, found row by row.
  const lanes = v2 ? findLanes(channels, lab, labels, w, h) : null;
  for (let pass = 0; pass < 6; pass++) {
    let moved = false;
    const patches = findPatches(labels, w, h).sort((a, b) => a.pixels.length - b.pixels.length);
    if (patches.length === 1) break;
    const touched = new Set<number>();
    for (const patch of patches) {
      const { label, pixels, border, perimeter } = patch;
      // Labels nearby may already have changed in this pass; leave those for the next one.
      if (touched.has(label) && pixels.length > 60) continue;
      const around = [...border.entries()].sort((a, b) => b[1] - a[1]);
      if (!around.length) continue;
      const [main, share] = around[0];
      const size = pixels.length / count;
      const thickness = (2 * pixels.length) / Math.max(1, perimeter);
      const give = (to: (k: number) => number, isGlare = false) => {
        for (const k of pixels) {
          labels[k] = to(k);
          if (isGlare) glare[k] = 1;
        }
        touched.add(label);
        moved = true;
      };
      if (pixels.length < 26) {
        give(() => main);
        continue;
      }
      // A thin strip whose colour lies between its two neighbours is only a blurred edge.
      if (thickness < 7 && around.length > 1) {
        const pair = around.slice(0, 3).flatMap(([a], i, all) => all.slice(i + 1).map(([b]) => [a, b]));
        const mixed = pair.find(([a, b]) => {
          const [p, q, c] = [palette[a], palette[b], palette[label]];
          const line = [0, 1, 2].map((i) => q[i] - p[i]);
          const size2 = line.reduce((sum, v) => sum + v * v, 0);
          const t = line.reduce((sum, v, i) => sum + v * (c[i] - p[i]), 0) / size2;
          return t > 0.1 && t < 0.9 && Math.hypot(...[0, 1, 2].map((i) => c[i] - p[i] - t * line[i])) < 13;
        });
        if (mixed) {
          give((k) => (apart(lab[k], palette[mixed[0]]) < apart(lab[k], palette[mixed[1]]) ? mixed[0] : mixed[1]));
          continue;
        }
      }
      // Light has soft borders, or is a slim streak along the nail. Paint has crisp ones.
      const tint = whitened(rgb[label], rgb[main]);
      // A reflection covers a small part of the paint it sits on; a large pale area is paint.
      // Paint covers; a lamp or window lets the paint show through. A large solid white area is petals, not light.
      const room = rgb[main].reduce((sum, v) => sum + 255 - v, 0);
      const veil = rgb[label].reduce((sum, v, i) => sum + v - rgb[main][i], 0) / Math.max(1, room);
      const solid = veil > 0.72 && size > 0.08;
      // On pale paint, a soft sheen and paler paint look the same, and either may stay.
      const pale = palette[main][0] > 60 && Math.min(...rgb[label]) < 225;
      const under = patches.reduce((sum, p) => sum + (p.label === main ? p.pixels.length : 0), 0);
      if (tint !== null && !solid && !pale && tint < 10 + 0.09 * Math.hypot(palette[main][1], palette[main][2]) && share > perimeter * 0.55 && (size < 0.24 || (size < 0.36 && share > perimeter * 0.9 && patch.height > patch.width * 1.2)) && (under > pixels.length * 1.5 || share > perimeter * 0.9)) {
        // White that also appears elsewhere on the nail is paint.
        const others = patches.reduce((sum, p) => sum + (p !== patch && p.label === label ? p.pixels.length : 0), 0);
        const elsewhere = others > pixels.length * 1.2;
        // Several sizeable white parts are petals or the like; one lamp does not make those.
        const repeated = elsewhere && others > count * 0.06;
        const streak = !elsewhere && size < 0.2 && patch.height > patch.width * 1.8 && patch.width < w * 0.24 && share > perimeter * 0.8;
        const window = !elsewhere && veil < 0.55 && size > 0.03 && patch.height > patch.width * 1.3 && share > perimeter * 0.85;
        if (streak || window || (!repeated && crispness(patch, main) < 0.42)) {
          give(() => main, true);
          continue;
        }
      }
      // The coloured glow around a reflection: no darker than the paint, soft-edged,
      // and wrapped around a spot already known to be light.
      const core = pixels.reduce((sum, k) => sum + glare[k], 0);
      if (core > pixels.length * 0.08 && size < 0.12 && share > perimeter * 0.8 && palette[label][0] > palette[main][0] && crispness(patch, main) < 0.55) {
        give(() => main, true);
        continue;
      }
      if (palette[label][0] < palette[main][0] && shaded(palette[label], palette[main]) < 14 && share > perimeter * 0.55 && size < 0.4 && size > 0.03 && thickness > 12 && crispness(patch, main) < 0.42) {
        give(() => main);
      }
    }
    if (!moved) break;
  }

  const lit = glare.reduce((sum, v, k) => sum + (v | (lanes ? lanes[k] : 0)), 0) / count;
  if (isPlain(lab, valid, glare, w, h, v2)) return { kind: "plain", texture: rebuildPlain(flat, channels, lab, glare, v2), lit };
  removeLight(channels, lab, change, palette, labels, glare, w, h, v2);
  return { kind: "artwork", texture: crispen(channels, w, h, flat.aspect), lit };
}

/**
 * One colour under uneven light changes slowly from side to side and hardly
 * from end to end. Whatever is left after taking that off is artwork.
 */
function isPlain(lab: Lab[], valid: Uint8Array, glare: Uint8Array, w: number, h: number, v2: boolean): boolean {
  // Glare fades out gradually, so leave some room around it.
  const near = boxBlur(Float32Array.from(glare), w, h, 7);
  const use = Float32Array.from(valid, (v, k) => (v && near[k] < 0.05 ? 1 : 0));
  if (use.reduce((a, b) => a + b, 0) < w * h * 0.3) return false;
  // Averages glitter away, but not brush strokes.
  const share = boxBlur(boxBlur(use, w, h, 4), w, h, 4);
  const soft = [0, 1, 2].map((c) => {
    const sum = boxBlur(boxBlur(Float32Array.from(lab, (l, k) => l[c] * use[k]), w, h, 4), w, h, 4);
    return sum.map((v, k) => v / Math.max(1e-3, share[k]));
  });
  const inner: number[] = [];
  for (let y = Math.round(h * 0.08); y < h * 0.92; y += 2)
    for (let x = Math.round(w * 0.1); x < w * 0.9; x += 2) if (use[y * w + x] && share[y * w + x] > 0.6) inner.push(y * w + x);
  if (inner.length < 400) return false;
  const off = new Float32Array(inner.length);
  for (let c = 0; c < 3; c++) {
    const mid = quantile(inner.map((k) => soft[c][k]), 0.5);
    const lines = (of: (k: number) => number, size: number, value: (k: number) => number) => {
      const groups: number[][] = Array.from({ length: size }, () => []);
      for (const k of inner) groups[of(k)].push(value(k));
      const middle = groups.map((g) => (g.length > 5 ? quantile(g, 0.5) : 0));
      // Experimental reader: only every other line near the middle is sampled. The rest would
      // count as "no change" and hide a stripe or a French tip a few lines wide.
      const sampled = v2 ? middle.filter((_, i) => groups[i].length > 5) : middle;
      // Light changes slowly; a painted stripe stands out from the lines around it.
      const bump = v2 ? sampled.reduce((most, v, i) => Math.max(most, Math.abs(v - quantile(sampled.slice(Math.max(0, i - 10), i + 11), 0.5))), 0) : 0;
      return { middle, bump, range: (q: number) => quantile(sampled, 1 - q) - quantile(sampled, q) };
    };
    const across = lines((k) => k % w, w, (k) => soft[c][k] - mid);
    const down = lines((k) => (k / w) | 0, h, (k) => soft[c][k] - mid - across.middle[k % w]);
    const limit = c === 0 ? 22 : 13;
    if (down.range(0.05) > limit) return false;
    if (c > 0 && across.range(0.08) > 22) return false;
    if (c === 0 && across.range(0.08) > 38) return false;
    if (v2 && across.bump > (c === 0 ? 12 : 9)) return false;
    inner.forEach((k, i) => (off[i] += (soft[c][k] - mid - across.middle[k % w] - down.middle[(k / w) | 0]) ** 2));
  }
  const left = off.map(Math.sqrt);
  return quantile(left, 0.9) < 7.5 && quantile(left, 0.98) < 13;
}

/** One flat colour, plus the glitter measured in it. */
function rebuildPlain(flat: FlatNail, channels: Float32Array[], lab: Lab[], glare: Uint8Array, v2: boolean): DesignTexture {
  const { width: w, height: h, valid } = flat;
  const count = w * h;
  const lum = Float32Array.from({ length: count }, (_, k) => luminance(channels[0][k], channels[1][k], channels[2][k]));
  const usable: number[] = [];
  for (let k = 0; k < count; k++) if (valid[k] && !glare[k]) usable.push(k);
  const values = usable.map((k) => lum[k]);
  // The sheen sits on top of the colour, so the true colour is below the average.
  const low = quantile(values, 0.25);
  const high = quantile(values, 0.6);
  const body = usable.filter((k) => lum[k] >= low && lum[k] <= high);
  const colour = channels.map((channel) => Float32Array.of(quantile(body.map((k) => channel[k]), 0.5)));
  if (v2) {
    // Experimental reader. Those lie all across the nail, so their light is the typical column's. The paint is as it looks where lit.
    const middle = quantile(body.map((k) => lab[k][0]), 0.5);
    const use = new Uint8Array(count);
    for (const k of usable) use[k] = 1;
    const light = columnLight(lab, (k) => (use[k] ? 0 : -1), [middle], w, h);
    brighten(colour, 0, clamp(quantile(light, LIT) / quantile(light, 0.5), 1, 2));
  }
  const base = colour.map((c) => c[0]);
  const data = new Uint8ClampedArray(count * 4);
  for (let k = 0; k < count; k++) data.set([base[0], base[1], base[2], 255], k * 4);
  return { width: w, height: h, data, aspect: flat.aspect, glitter: measureGlitter(lum, channels, usable, valid, w, h) };
}

function measureGlitter(lum: Float32Array, channels: Float32Array[], usable: number[], valid: Uint8Array, w: number, h: number): Glitter | undefined {
  const around = boxBlur(boxBlur(lum, w, h, 5), w, h, 5);
  const inner = usable.filter((k) => {
    const x = k % w;
    const y = (k / w) | 0;
    return x > w * 0.12 && x < w * 0.88 && y > h * 0.1 && y < h * 0.9 && valid[k];
  });
  if (inner.length < 500) return undefined;
  const rise = Float32Array.from(inner, (k) => lum[k] - around[k]);
  const noise = quantile(rise.map(Math.abs), 0.5);
  const bar = Math.max(13, noise * 3.2);
  const on = new Int8Array(w * h);
  inner.forEach((k, i) => { if (rise[i] > bar) on[k] = 1; });
  const flecks = findPatches(on, w, h).filter((p) => p.label === 1 && p.pixels.length >= 5 && Math.max(p.width, p.height) < w * 0.09 && Math.max(p.width, p.height) < 3.2 * Math.min(p.width, p.height));
  const grain = clamp((noise - 1.6) / 6, 0, 1);
  const density = (flecks.length * w * w) / inner.length;
  if (density < 12 && grain < 0.08) return undefined;
  const bright = flecks.flatMap((p) => p.pixels.filter((k) => lum[k] - around[k] > bar * 1.3));
  const colour = bright.length ? channels.map((c) => quantile(bright.map((k) => c[k]), 0.75)) : [255, 255, 255];
  const radius = flecks.length ? Math.sqrt(quantile(flecks.map((p) => p.pixels.length), 0.5) / Math.PI) / w : 0.008;
  return { grain, density: density < 12 ? 0 : density, radius, colour: colour as [number, number, number] };
}

/** Takes reflections and the darkening towards the sides out of the artwork, in place. */
function removeLight(channels: Float32Array[], lab: Lab[], change: Float32Array, palette: Lab[], labels: Int8Array, glare: Uint8Array, w: number, h: number, v2: boolean) {
  const count = w * h;
  const spreadOut = (f: Float32Array) => boxBlur(boxBlur(f, w, h, 3), w, h, 3);
  const near = spreadOut(Float32Array.from(glare));
  const soft = near.map((v) => Math.min(1, v * 5));
  const colour = palette.map((_, label) => {
    const own: number[] = [];
    for (let k = 0; k < count; k += 3) if (labels[k] === label && !glare[k]) own.push(k);
    return own.length > 10 ? channels.map((channel) => quantile(own.map((k) => channel[k]), 0.5)) : null;
  });
  // The same paint right beside the reflection is a better guide than its average colour.
  const beside = palette.map((_, label) => {
    if (!colour[label] || !glare.some((g, k) => g && labels[k] === label)) return null;
    const use = Float32Array.from(labels, (l, k) => (l === label && soft[k] < 0.05 ? 1 : 0));
    const blur = (f: Float32Array) => boxBlur(boxBlur(f, w, h, 16), w, h, 16);
    const share = blur(use);
    const near = channels.map((channel) => blur(Float32Array.from(channel, (v, k) => v * use[k])));
    return (k: number) => near.map((f, c) => (f[k] + 0.02 * colour[label]![c]) / (share[k] + 0.02));
  });
  const veil = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    if (!glare[k]) continue;
    const under = beside[labels[k]]?.(k);
    if (!under) continue;
    const own = luminance(under[0], under[1], under[2]);
    veil[k] = clamp((luminance(channels[0][k], channels[1][k], channels[2][k]) - own) / Math.max(20, 255 - own), 0, 1);
  }
  // A strong reflection hides the paint, and its rim is spoilt by the camera's sharpening as well.
  const strength = spreadOut(veil).map((v, k) => v / Math.max(0.01, near[k]));
  for (let k = 0; k < count; k++) {
    const under = soft[k] > 0.02 ? beside[labels[k]]?.(k) : null;
    if (!under) continue;
    // Solve pixel = paint + t * (white - paint); where little paint shows through, use the paint beside it.
    const own = luminance(under[0], under[1], under[2]);
    const t = clamp((luminance(channels[0][k], channels[1][k], channels[2][k]) - own) / Math.max(20, 255 - own), 0, 0.95);
    const trust = clamp((0.6 - Math.max(t, strength[k] * 1.3)) / 0.4, 0, 1);
    const amount = soft[k];
    for (let c = 0; c < 3; c++) {
      const solved = clamp((channels[c][k] - 255 * t) / (1 - t), 0, 255);
      const paint = trust * solved + (1 - trust) * under[c];
      channels[c][k] += (paint - channels[c][k]) * amount;
    }
  }
  const own = palette.map((_, label) => {
    const light: number[] = [];
    for (let k = 0; k < count; k += 3) if (labels[k] === label) light.push(lab[k][0]);
    return quantile(light, 0.5);
  });
  if (v2) {
    // Experimental reader: the same paint should be equally light in every column, and as light as where it faces the light.
    // Edges are a mix of two paints, so only pixels away from them say how lit their paint is.
    const even = columnLight(lab, (k) => (glare[k] || change[k] > 6 ? -1 : labels[k]), own, w, h);
    const lit = quantile(even, LIT);
    for (let k = 0; k < count; k++) brighten(channels, k, clamp(lit / even[k % w], 0.7, 2.5));
    return;
  }
  // The same paint should be equally light in every column.
  const profile = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const ratio: number[] = [];
    for (let k = x; k < count; k += w) if (!glare[k] && own[labels[k]] > 12) ratio.push(lab[k][0] / own[labels[k]]);
    profile[x] = ratio.length > h * 0.2 ? quantile(ratio, 0.5) : 1;
  }
  const even = boxBlur(boxBlur(profile, w, 1, 9), w, 1, 9);
  for (let k = 0; k < count; k++) {
    const gain = clamp(1 / even[k % w], 0.8, 1.35) ** 0.8;
    for (const channel of channels) channel[k] = Math.min(255, channel[k] * gain);
  }
}

/**
 * Doubles the size and steepens edges that are already there. Each pixel moves
 * towards the lighter or darker side of its edge, never past it, so no halos.
 */
function crispen(channels: Float32Array[], w: number, h: number, aspect: number): DesignTexture {
  const W = w * 2;
  const H = h * 2;
  const big = channels.map((channel) => {
    const out = new Float32Array(W * H);
    for (let Y = 0; Y < H; Y++)
      for (let X = 0; X < W; X++) {
        const x = clamp((X + 0.5) / 2 - 0.5, 0, w - 1.001);
        const y = clamp((Y + 0.5) / 2 - 0.5, 0, h - 1.001);
        const k = (y | 0) * w + (x | 0);
        const fx = x - (x | 0);
        const fy = y - (y | 0);
        out[Y * W + X] = (channel[k] * (1 - fx) + channel[k + 1] * fx) * (1 - fy) + (channel[k + w] * (1 - fx) + channel[k + w + 1] * fx) * fy;
      }
    return boxBlur(out, W, H, 1);
  });
  return { width: W, height: H, data: steepen(big, W, H, 4), aspect };
}

/** Pulls each pixel towards the lighter or darker side of the edge it lies on, looking `reach` pixels around. */
export function steepen(big: Float32Array[], W: number, H: number, reach: number): Uint8ClampedArray {
  const lum = big[0].map((r, k) => luminance(r, big[1][k], big[2][k]));
  const data = new Uint8ClampedArray(W * H * 4);
  const stride = Math.max(1, Math.round(reach / 2));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const k = y * W + x;
      let dark = k;
      let light = k;
      for (let dy = -reach; dy <= reach; dy += stride)
        for (let dx = -reach; dx <= reach; dx += stride) {
          const n = clamp(y + dy, 0, H - 1) * W + clamp(x + dx, 0, W - 1);
          if (lum[n] < lum[dark]) dark = n;
          if (lum[n] > lum[light]) light = n;
        }
      const step = lum[light] - lum[dark];
      const at = step > 1 ? (lum[k] - lum[dark]) / step : 0.5;
      const steep = at ** 2.4 / (at ** 2.4 + (1 - at) ** 2.4);
      const push = (steep - at) * clamp((step - 8) / 24, 0, 1);
      for (let c = 0; c < 3; c++) data[k * 4 + c] = big[c][k] + push * (big[c][light] - big[c][dark]);
      data[k * 4 + 3] = 255;
    }
  return data;
}
