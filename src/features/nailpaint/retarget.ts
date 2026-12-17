/**
 * Fits a picture to a nail of other proportions without cutting it up. The
 * picture stays in one piece, like a drawing on rubber: rows and columns that
 * hold detail keep their proportions, and plain ones give way. Lines never
 * break, nothing is repeated, and nothing falls off the nail.
 *
 * Axis-aligned warping after Panozzo, Weber and Sorkine, "Robust Image
 * Retargeting via Axis-Aligned Deformation" (2012).
 */
import { clamp, rgbToLab } from "./geometry";
import { boxBlur } from "./swatch";

export interface Picture {
  width: number;
  height: number;
  /** RGB, 0 to 255. */
  rgb: Float32Array;
}

const COLS = 32;

/**
 * How much each cell would suffer from being squashed. A straight line or an
 * edge only has detail in one direction and stretches unnoticed; petals, rays
 * and stars have detail in both.
 */
export function detailOf({ width: w, height: h, rgb }: Picture, cols: number, rows: number): Float32Array {
  const lab = [0, 1, 2].map(() => new Float32Array(w * h));
  for (let k = 0; k < w * h; k++) rgbToLab(rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2]).forEach((v, c) => (lab[c][k] = v));
  const step = Math.max(1, Math.round(w / 150));
  const [xx, yy, xy] = [0, 1, 2].map(() => new Float32Array(w * h));
  for (const channel of lab) {
    const soft = boxBlur(channel, w, h, step);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        const dx = soft[y * w + Math.min(w - 1, x + step)] - soft[y * w + Math.max(0, x - step)];
        const dy = soft[Math.min(h - 1, y + step) * w + x] - soft[Math.max(0, y - step) * w + x];
        xx[k] += dx * dx;
        yy[k] += dy * dy;
        xy[k] += dx * dy;
      }
  }
  const reach = Math.round(w * 0.05);
  const around = (f: Float32Array) => boxBlur(boxBlur(f, w, h, reach), w, h, reach);
  const [a, b, c] = [around(xx), around(yy), around(xy)];
  const out = new Float32Array(cols * rows);
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const k = Math.floor(((i + 0.5) / rows) * h) * w + Math.floor(((j + 0.5) / cols) * w);
      const half = Math.max(0, a[k] + b[k]) / 2; // Blurring can leave a hair below zero.
      const turn = Math.hypot((a[k] - b[k]) / 2, c[k]);
      out[i * cols + j] = Math.sqrt(Math.max(0, half - turn)) + 0.12 * Math.sqrt(half + turn);
    }
  const sorted = Float32Array.from(out).sort();
  const top = Math.max(6, sorted[Math.floor(sorted.length * 0.95)]);
  // The sides of a nail curve away from view, so a stretch there shows least.
  return out.map((v, k) => {
    const toSide = Math.min((k % cols) + 0.5, cols - 0.5 - (k % cols)) / cols;
    return Math.min(1, v / top) * clamp(0.15 + toSide / 0.2, 0, 1);
  });
}

/** Solves `m` x = `v` in place, for a symmetric system of a hundred or so unknowns. */
function solve(m: Float64Array[], v: Float64Array): Float64Array {
  const n = v.length;
  for (let i = 0; i < n; i++) {
    let best = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[best][i])) best = r;
    [m[i], m[best]] = [m[best], m[i]];
    [v[i], v[best]] = [v[best], v[i]];
    for (let r = i + 1; r < n; r++) {
      const f = m[r][i] / m[i][i];
      if (!f) continue;
      for (let c = i; c < n; c++) m[r][c] -= f * m[i][c];
      v[r] -= f * v[i];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let c = i + 1; c < n; c++) v[i] -= m[i][c] * v[c];
    v[i] /= m[i][i];
  }
  return v;
}

/**
 * How much each column and row is scaled, so detailed cells are scaled alike in
 * both directions. Columns average 1 and rows average `scale`.
 */
export function sizesFor(detail: Float32Array, cols: number, rows: number, scale: number): { across: number[]; along: number[] } {
  const n = cols + rows;
  const ROOM = 0.008;
  const EVEN = 0.25;
  const pinned = new Map<number, number>();
  const least = (i: number) => (i < cols ? 0.45 : 0.35 * Math.min(1, scale));
  let x: Float64Array = new Float64Array(n);
  for (let round = 0; round < 12; round++) {
    const m = Array.from({ length: n + 2 }, () => new Float64Array(n + 2));
    const v = new Float64Array(n + 2);
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const cost = detail[i * cols + j] ** 2;
        const r = cols + i;
        m[j][j] += cost;
        m[r][r] += cost;
        m[j][r] -= cost;
        m[r][j] -= cost;
      }
    for (let i = 0; i < n; i++) {
      const [size, usual] = i < cols ? [rows, 1] : [cols, scale];
      m[i][i] += ROOM * size;
      v[i] += ROOM * size * usual;
      if (i !== cols - 1 && i !== n - 1) {
        const f = EVEN * size;
        m[i][i] += f;
        m[i + 1][i + 1] += f;
        m[i][i + 1] -= f;
        m[i + 1][i] -= f;
      }
      const total = i < cols ? n : n + 1;
      m[i][total] = m[total][i] = 1;
    }
    v[n] = cols;
    v[n + 1] = rows * scale;
    for (const [i, to] of pinned) {
      m[i].fill(0);
      m[i][i] = 1;
      v[i] = to;
    }
    x = solve(m, v);
    let more = false;
    for (let i = 0; i < n; i++)
      if (!pinned.has(i) && x[i] < least(i)) {
        pinned.set(i, least(i));
        more = true;
      }
    if (!more) break;
  }
  return { across: Array.from(x.slice(0, cols)), along: Array.from(x.slice(cols, n)) };
}

/** For evenly spaced places in the result (0 to 1), where they come from in the picture (0 to 1). */
function sourceOf(sizes: number[], steps: number): Float32Array {
  const ends = [0];
  for (const s of sizes) ends.push(ends[ends.length - 1] + s);
  const total = ends[sizes.length];
  // Cell borders joined by a smooth curve, so lines bend instead of kinking.
  const raw = new Float32Array(steps);
  let cell = 0;
  for (let i = 0; i < steps; i++) {
    const at = ((i + 0.5) / steps) * total;
    while (cell < sizes.length - 1 && ends[cell + 1] < at) cell++;
    raw[i] = (cell + (at - ends[cell]) / sizes[cell]) / sizes.length;
  }
  const reach = Math.max(1, Math.round(steps / sizes.length / 2));
  return raw.map((_, i) => {
    let sum = 0;
    // Mirrored past the ends, which keeps the ends in place.
    for (let d = -reach; d <= reach; d++) sum += i + d < 0 ? -raw[-(i + d) - 1] : i + d >= steps ? 2 - raw[2 * steps - 1 - i - d] : raw[i + d];
    return clamp(sum / (2 * reach + 1), 0, 1);
  });
}

/** The picture redrawn `width` by `height`, with its detail kept in proportion. */
export function retarget(picture: Picture, width: number, height: number): Picture {
  const { width: w, height: h, rgb } = picture;
  const rows = Math.max(8, Math.round((COLS * h) / w));
  const { across, along } = sizesFor(detailOf(picture, COLS, rows), COLS, rows, height / width / (h / w));
  // Several readings per pixel, so thin lines survive being made smaller.
  const N = 3;
  const xs = sourceOf(across, width * N);
  const ys = sourceOf(along, height * N);
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height * N; y++) {
    const sy = clamp(ys[y] * h - 0.5, 0, h - 1.001);
    const iy = sy | 0;
    const fy = sy - iy;
    for (let x = 0; x < width * N; x++) {
      const sx = clamp(xs[x] * w - 0.5, 0, w - 1.001);
      const ix = sx | 0;
      const fx = sx - ix;
      const k = (iy * w + ix) * 3;
      const at = (((y / N) | 0) * width + ((x / N) | 0)) * 3;
      for (let c = 0; c < 3; c++)
        out[at + c] += ((rgb[k + c] * (1 - fx) + rgb[k + 3 + c] * fx) * (1 - fy) + (rgb[k + w * 3 + c] * (1 - fx) + rgb[k + w * 3 + 3 + c] * fx) * fy) / (N * N);
    }
  }
  return { width, height, rgb: out };
}
