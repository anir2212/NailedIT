/**
 * Reads what a hand photo looks like, so nails added to it belong there: where
 * its light comes from, how soft its focus is, and how grainy it is.
 *
 * Light is one direction for the whole photo. Every nail then reflects it from
 * its own angle, which is why no two fingers show quite the same highlight.
 */
import type { PixelBuffer } from "./curvedPlacement";
import { clamp, dot, hash2, luminance, perp, rgbToLab, type Vec } from "./geometry";
import { boxBlur } from "./swatch";
import { HALF_ARC, rowAt, toLocal, toPhoto, xToColumn, type NailFit } from "./nailSurface";

/** How much a nail bends from cuticle to tip, in radians. */
const LENGTH_CURVE = 0.9;
/** Above and slightly left, for photos that show no usable reflection. */
const USUAL_LIGHT: Vec3 = [-0.3, -0.36, 0.883];

type Vec3 = [number, number, number];

export interface NailLook {
  /** Where the reflection falls: angle around the nail, and angle along it. */
  around: number;
  along: number;
  /** The same light in the photo's plane, for shadows. */
  from: Vec;
  /** Share of the nail's length that stands clear of the fingertip. */
  spare: number;
  /** 0 = overcast, 1 = a bare bulb or direct sun. */
  hardness: number;
  /** Photo softness as a Gaussian radius, in pixels. */
  blur: number;
  /** Photo grain, as a standard deviation in brightness levels. */
  grain: number;
  /** The photo's real noise beside the nail, and how far its specks spread, in pixels. */
  noise?: { strength: number; size: number };
  /** Brightness a white surface has in this photo. */
  white?: number;
  /** Colour of the skin behind the nails, for polish that lets it show through. */
  skin?: [number, number, number];
  /** Below 1 for a finger in more shadow than the others. */
  shade?: number;
  /** The reflection the wearer's bare nail really shows, when it has a clear one. */
  mirror?: Mirror;
}

/** A reflection cut out of the photo: how strong it is at each pixel, 0 to 1. */
export interface Mirror {
  x0: number;
  y0: number;
  w: number;
  h: number;
  data: Float32Array;
  colour: [number, number, number];
}

const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[clamp(Math.floor(sorted.length * q), 0, sorted.length - 1)] ?? 0;
};

/** Angles of the surface facing away from a nail's middle, at a column (0..1) and share of its length. */
export const surfaceAngles = (column: number, s: number, fit: Pick<NailFit, "roll">) => ({
  around: (column * 2 - 1) * HALF_ARC + fit.roll,
  along: (s - 0.5) * LENGTH_CURVE,
});

const toScene = (fit: NailFit, around: number, along: number): Vec3 => {
  const side = perp(fit.u);
  const a = Math.cos(along) * Math.sin(around);
  const b = Math.sin(along);
  return [a * side.x + b * fit.u.x, a * side.y + b * fit.u.y, Math.cos(along) * Math.cos(around)];
};

const toNail = (fit: NailFit, light: Vec3) => {
  const flat = { x: light[0], y: light[1] };
  return { around: Math.atan2(dot(flat, perp(fit.u)), light[2]), along: Math.asin(clamp(dot(flat, fit.u), -1, 1)) };
};

const brightness = (photo: PixelBuffer, x: number, y: number) => {
  const k = (clamp(Math.round(y), 0, photo.height - 1) * photo.width + clamp(Math.round(x), 0, photo.width - 1)) * 4;
  return luminance(photo.data[k], photo.data[k + 1], photo.data[k + 2]);
};

/** The reflection already on this nail, if there is a clear one. */
function findReflection(photo: PixelBuffer, fit: NailFit) {
  const spots: { column: number; s: number; l: number }[] = [];
  // Stops short of the free edge, which is pale without any light on it.
  for (let s = 0.1; s < 0.8; s += 0.02) {
    const row = rowAt(fit.rows, s);
    for (let i = 0.13; i < 0.88; i += 0.025) {
      const x = row.left + i * (row.right - row.left);
      const p = toPhoto(fit, x, s * fit.length);
      let l = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) l += brightness(photo, p.x + dx, p.y + dy) / 5;
      spots.push({ column: xToColumn(x, fit), s, l });
    }
  }
  const levels = spots.map((p) => p.l);
  const usual = quantile(levels, 0.5);
  const peak = quantile(levels, 0.995);
  if (peak - usual < 30) return null;
  const bright = spots.filter((p) => p.l > usual + 0.6 * (peak - usual));
  if (bright.length / spots.length > 0.14) return null;
  const mean = (of: (p: (typeof spots)[number]) => number) => bright.reduce((sum, p) => sum + of(p), 0) / bright.length;
  const [column, s] = [mean((p) => p.column), mean((p) => p.s)];
  // Scattered specks are glitter or texture, not one light.
  if (Math.sqrt(mean((p) => (p.column - column) ** 2)) > 0.14) return null;
  return { ...surfaceAngles(column, s, fit), contrast: peak - usual };
}

/** Cuts out the reflection on a bare nail, so polish can show the same one. */
export function readMirror(photo: PixelBuffer, fit: NailFit, noise = 0): Mirror | undefined {
  const corners = [[fit.left, 0], [fit.right, 0], [fit.left, fit.length], [fit.right, fit.length]].map(([x, y]) => toPhoto(fit, x, y));
  const x0 = clamp(Math.floor(Math.min(...corners.map((c) => c.x))), 0, photo.width - 1);
  const y0 = clamp(Math.floor(Math.min(...corners.map((c) => c.y))), 0, photo.height - 1);
  const w = clamp(Math.ceil(Math.max(...corners.map((c) => c.x))), x0 + 1, photo.width) - x0;
  const h = clamp(Math.ceil(Math.max(...corners.map((c) => c.y))), y0 + 1, photo.height) - y0;
  // How far along the nail each pixel lies; -1 off the nail or at its rim, where skin shines too.
  const along = new Float32Array(w * h).fill(-1);
  let light: Float32Array = new Float32Array(w * h);
  const bed: number[] = [];
  let area = 0;
  for (let k = 0; k < w * h; k++) {
    const at = { x: x0 + (k % w), y: y0 + ((k / w) | 0) };
    const p = toLocal(fit, at);
    const s = p.y / fit.length;
    if (s < 0.14 || s > 0.97) continue;
    const row = rowAt(fit.rows, s);
    const rim = 0.1 * (row.right - row.left);
    if (p.x < row.left + rim || p.x > row.right - rim) continue;
    along[k] = s;
    area++;
  }
  for (let k = 0; k < w * h; k++) light[k] = brightness(photo, x0 + (k % w), y0 + ((k / w) | 0));
  // In a grainy photo the brightest specks are noise, not light.
  const calm = noise > 2 ? Math.max(1, Math.round((fit.right - fit.left) * 0.02)) : 0;
  if (calm) light = boxBlur(boxBlur(light, w, h, calm), w, h, calm);
  for (let k = 0; k < w * h; k++) if (along[k] >= 0 && along[k] < 0.7) bed.push(light[k]);
  if (bed.length < 60) return undefined;
  const usual = quantile(bed, 0.5);
  const peak = quantile(bed, 0.997);
  // A bare nail's free edge is pale too, but a lamp or window outshines it clearly.
  if (peak - usual < 45) return undefined;
  const data = new Float32Array(w * h);
  const tip = along.reduce((n, s) => n + (s > 0.88 ? 1 : 0), 0);
  // Starts with the whole glow. Where that runs into the pale free edge, only the brighter heart is sure to be light.
  for (const part of [0.3, 0.45, 0.6]) {
    const low = usual + part * (peak - usual);
    const seen = new Uint8Array(w * h);
    let largest: number[] = [];
    for (let start = 0; start < w * h; start++) {
      if (seen[start] || along[start] < 0 || light[start] < low) continue;
      const spot = [start];
      seen[start] = 1;
      for (let i = 0; i < spot.length; i++)
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = (spot[i] % w) + dx;
          const y = ((spot[i] / w) | 0) + dy;
          const n = y * w + x;
          if (x < 0 || y < 0 || x >= w || y >= h || seen[n] || along[n] < 0 || light[n] < low) continue;
          seen[n] = 1;
          spot.push(n);
        }
      if (spot.length > largest.length) largest = spot;
    }
    // Specks are dust or dry skin. A large pale part, or one right across the tip, is the nail itself.
    if (largest.length < area * 0.008) return undefined;
    if (largest.length > area * 0.18 || largest.filter((k) => along[k] > 0.88).length > tip * 0.45) continue;
    const top = quantile(largest.map((k) => light[k]), 0.9);
    if (top < usual + 0.7 * (peak - usual)) return undefined;
    for (const k of largest) data[k] = clamp((light[k] - low) / (top - low), 0, 1);
    break;
  }
  if (!data.some((v) => v > 0.7)) return undefined;
  const sum = [0, 0, 0, 0];
  for (let k = 0; k < w * h; k++) {
    if (data[k] < 0.7) continue;
    const at = ((y0 + ((k / w) | 0)) * photo.width + x0 + (k % w)) * 4;
    for (let c = 0; c < 3; c++) sum[c] += photo.data[at + c];
    sum[3]++;
  }
  const colour = [0, 1, 2].map((c) => (sum[3] ? sum[c] / sum[3] : 250)) as [number, number, number];
  // Polish is smoother than a bare nail, so the same light looks rounder in it.
  const round = Math.max(1, Math.round((fit.right - fit.left) * 0.014));
  return { x0, y0, w, h, data: boxBlur(boxBlur(data, w, h, round), w, h, round), colour };
}

/** Softness and grain of the photo around one nail. */
export function readFocus(photo: PixelBuffer, fit: NailFit): { blur: number; grain: number } {
  const reach = fit.length * 1.3;
  const c = toPhoto(fit, (fit.left + fit.right) / 2, fit.length * 0.3);
  const steps: number[] = [];
  const noise: number[] = [];
  const R = 7;
  const gap = Math.max(1, Math.round(reach / 45));
  for (let y = c.y - reach; y <= c.y + reach; y += gap)
    for (let x = c.x - reach; x <= c.x + reach; x += gap) {
      if (x < R || y < R || x >= photo.width - R || y >= photo.height - R) continue;
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const line = Array.from({ length: 2 * R + 1 }, (_, i) => brightness(photo, x + dx * (i - R), y + dy * (i - R)));
        const step = Math.max(...line.slice(1).map((v, i) => Math.abs(v - line[i])));
        const range = Math.max(...line) - Math.min(...line);
        // Clean edges only: thin lines climb faster than an edge of the same softness.
        if (range > 40 && Math.abs(line[0] - line[2 * R]) > range * 0.85) steps.push(step / range);
        if (range < 14) {
          const mid = line.slice(R - 3, R + 4);
          // Second differences ignore the slow change of light across skin.
          const bends = mid.slice(2).map((v, i) => v - 2 * mid[i + 1] + mid[i]);
          noise.push(Math.sqrt(bends.reduce((sum, b) => sum + b * b, 0) / bends.length / 6));
        }
      }
    }
  // Shadows and folds of skin are soft in any photo; its focus shows in the sharpest edges.
  // A step blurred by a Gaussian of radius r climbs at most 0.4 / r per pixel.
  const blur = steps.length > 20 ? clamp(0.4 / quantile(steps, 0.93), 0.5, fit.length * 0.05) : 0.8;
  return { blur, grain: noise.length > 20 ? clamp(quantile(noise, 0.5), 0, 6) : 0 };
}

/**
 * Noise of the photo around one nail, measured where it is smoothest, since
 * wrinkles and fabric are not noise. Real polish is about as noisy as that.
 */
export function readNoise(photo: PixelBuffer, fit: NailFit): { strength: number; size: number } {
  const reach = fit.length * 1.5;
  const c = toPhoto(fit, (fit.left + fit.right) / 2, fit.length / 2);
  const x0 = clamp(Math.floor(c.x - reach), 0, photo.width - 1);
  const y0 = clamp(Math.floor(c.y - reach), 0, photo.height - 1);
  const w = clamp(Math.ceil(c.x + reach), x0 + 1, photo.width) - x0;
  const h = clamp(Math.ceil(c.y + reach), y0 + 1, photo.height) - y0;
  const light = Float32Array.from({ length: w * h }, (_, k) => brightness(photo, x0 + (k % w), y0 + ((k / w) | 0)));
  const slow = boxBlur(boxBlur(light, w, h, 2), w, h, 2);
  const fine = light.map((v, k) => v - slow[k]);
  const SIDE = 9;
  const patches: { level: number; next: number }[] = [];
  for (let y = 0; y + SIDE < h; y += 5)
    for (let x = 0; x + SIDE < w; x += 5) {
      const middle = slow[(y + 4) * w + x + 4];
      // Pure white and pure black hide the noise.
      if (middle > 244 || middle < 12) continue;
      let own = 0;
      let next = 0;
      for (let j = 0; j < SIDE; j++)
        for (let i = 0; i < SIDE; i++) {
          const k = (y + j) * w + x + i;
          own += fine[k] * fine[k];
          next += fine[k] * (fine[k + 1] + fine[k + w]) * 0.5;
        }
      patches.push({ level: Math.sqrt(own) / SIDE, next: next / Math.max(1e-6, own) });
    }
  if (patches.length < 20) return { strength: 0, size: 0.5 };
  const strength = quantile(patches.map((p) => p.level), 0.12);
  const alike = quantile(patches.filter((p) => p.level <= strength * 1.25).map((p) => p.next), 0.5);
  // Noise blurred by a Gaussian of radius r has neighbours alike by exp(-1 / 4r²).
  return { strength: clamp(strength, 0, 12), size: alike > 0.02 ? clamp(0.5 / Math.sqrt(-Math.log(Math.min(0.9, alike))), 0.3, 1.5) : 0.3 };
}

/**
 * Brightness of white in this photo: its brightest surfaces, nails left out.
 * In photos of real white polish, the polish came out at 0.93 times this.
 */
export function readWhite(photo: PixelBuffer, fits: NailFit[]): number {
  const step = Math.max(1, Math.round(Math.max(photo.width, photo.height) / 500));
  const levels: number[] = [];
  for (let y = step; y < photo.height - step; y += step)
    for (let x = step; x < photo.width - step; x += step) {
      const onNail = fits.some((fit) => {
        const p = toLocal(fit, { x, y });
        return p.x > fit.left && p.x < fit.right && p.y > 0 && p.y < fit.length;
      });
      if (onNail) continue;
      let l = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) l += brightness(photo, x + dx, y + dy) / 5;
      levels.push(l);
    }
  return levels.length ? quantile(levels, 0.995) : 255;
}

/** The usual colour of the fingers just behind the nails, where there is always skin. */
export function readSkin(photo: PixelBuffer, fits: NailFit[]): [number, number, number] {
  const seen: number[][] = [[], [], []];
  for (const fit of fits)
    for (const back of [0.16, 0.26, 0.36])
      for (const across of [0.3, 0.5, 0.7]) {
        const p = toPhoto(fit, fit.left + across * (fit.right - fit.left), -back * (fit.right - fit.left));
        const k = (clamp(Math.round(p.y), 0, photo.height - 1) * photo.width + clamp(Math.round(p.x), 0, photo.width - 1)) * 4;
        for (let c = 0; c < 3; c++) seen[c].push(photo.data[k + c]);
      }
  return seen.map((v) => quantile(v, 0.5)) as [number, number, number];
}

/**
 * How much nail stands past the fingertip: the stretch towards the tip with no
 * skin on either side. Says none when unsure, such as against a palm.
 */
function findSpare(photo: PixelBuffer, fit: NailFit): number {
  const width = fit.right - fit.left;
  const beside = (s: number, side: number) => {
    const row = rowAt(fit.rows, s);
    const sum = [0, 0, 0];
    for (const d of [0.07, 0.1, 0.13]) {
      const p = toPhoto(fit, side < 0 ? row.left - d * width : row.right + d * width, s * fit.length);
      const k = (clamp(Math.round(p.y), 0, photo.height - 1) * photo.width + clamp(Math.round(p.x), 0, photo.width - 1)) * 4;
      for (let c = 0; c < 3; c++) sum[c] += photo.data[k + c] / 3;
    }
    return rgbToLab(sum[0], sum[1], sum[2]);
  };
  const skin = [-1, 1].map((side) => {
    const colours = [0.2, 0.26, 0.32, 0.38, 0.44].map((s) => beside(s, side));
    return [0, 1, 2].map((c) => quantile(colours.map((l) => l[c]), 0.5));
  });
  // Both sides must start out as skin of one colour for this to mean anything.
  const apart = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * 0.6, a[1] - b[1], a[2] - b[2]);
  if (apart(skin[0], skin[1]) > 20) return 0;
  let clearFrom = 1;
  for (let s = 0.96; s > 0.4; s -= 0.02) {
    if ([0, 1].some((i) => apart(beside(s, i ? 1 : -1), skin[i]) < 16)) break;
    clearFrom = s;
  }
  return 1 - clearFrom;
}

/** One look per nail, in the order given. */
export function readLook(photo: PixelBuffer, fits: NailFit[]): NailLook[] {
  const own = fits.map((fit) => findReflection(photo, fit));
  const seen = own.flatMap((r, i) => (r ? [{ dir: toScene(fits[i], r.around, r.along), contrast: r.contrast }] : []));
  // The direction most reflections agree on.
  const near = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > Math.cos(0.6);
  const group = seen.map((a) => seen.filter((b) => near(a.dir, b.dir))).sort((a, b) => b.length - a.length)[0] ?? [];
  let light = USUAL_LIGHT;
  if (group.length) {
    const sum = [0, 1, 2].map((i) => group.reduce((total, g) => total + g.dir[i], 0));
    const size = Math.hypot(...sum);
    light = sum.map((v) => v / size) as Vec3;
  }
  const hardness = group.length ? clamp((quantile(group.map((g) => g.contrast), 0.5) - 25) / 90, 0.15, 1) : 0.45;
  // Skin beside a nail only loosely follows how bright its polish looks, so shadow is followed gently.
  const beside = fits.map((fit) => {
    const reach = (fit.right - fit.left) * 0.12;
    const levels = [0.1, 0.2, 0.3, 0.4, 0.5].flatMap((s) => {
      const row = rowAt(fit.rows, s);
      return [toPhoto(fit, row.left - reach, s * fit.length), toPhoto(fit, row.right + reach, s * fit.length), toPhoto(fit, fit.left + (s * 2 - 0.1) * (fit.right - fit.left), -reach * 1.5)];
    }).map((p) => brightness(photo, p.x, p.y));
    return quantile(levels, 0.5);
  });
  const usual = quantile(beside, 0.5);
  // Some photos hold nothing white. No skin reflects much over half the light, so white is at least this bright.
  const white = Math.max(readWhite(photo, fits), Math.min(255, 255 * ((usual / 255) ** 2.2 / 0.6) ** (1 / 2.2)));
  const skin = readSkin(photo, fits);
  return fits.map((fit, i) => {
    const noise = readNoise(photo, fit);
    const expected = toNail(fit, light);
    const reflection = own[i];
    const trusted = reflection && near(toScene(fit, reflection.around, reflection.along), light);
    const spot = trusted ? reflection : expected;
    // No nail is a perfect cylinder: a little unevenness, always the same for the same nail.
    const uneven = (n: number) => hash2(Math.round(fit.cuticle.x) + n, Math.round(fit.cuticle.y) - n) - 0.5;
    return {
      around: clamp(spot.around + 0.12 * uneven(1), -0.95, 0.95),
      along: clamp(spot.along + 0.16 * uneven(2), -0.5, 0.5),
      from: { x: light[0], y: light[1] },
      spare: findSpare(photo, fit),
      hardness: clamp(hardness + 0.2 * uneven(3), 0.1, 1),
      mirror: readMirror(photo, fit, noise.strength),
      noise,
      white,
      skin,
      shade: clamp((beside[i] / Math.max(1, usual)) ** 0.35, 0.8, 1),
      ...readFocus(photo, fit),
    };
  });
}
