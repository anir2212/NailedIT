/**
 * Finishes a motif that the old nail's side cut through, such as half a flower,
 * from its own visible part: flowers and snowflakes look the same when turned,
 * hearts and faces when mirrored. Motifs that fit neither are left alone.
 */
import { clamp } from "./geometry";

export interface CutPicture {
  width: number;
  height: number;
  /** Lab colour per pixel, with the background's own colour wherever there is no motif. */
  lab: Float32Array;
  /** How much of each pixel is motif, 0 to 1. */
  cover: Float32Array;
  /** 1 where a pixel belongs to the motif that was cut. */
  own: Uint8Array;
  /** First and last trusted column of each row. Beyond them the nail curved away or ended. */
  first: ArrayLike<number>;
  last: ArrayLike<number>;
}

/** Where a missing pixel's colour can be copied from. */
export interface Motif {
  x: number;
  y: number;
  radius: number;
  source: (x: number, y: number) => { x: number; y: number } | null;
}

const TURNS = 72;
const RINGS = 11;

export function completeMotif(picture: CutPicture, cut: { side: 0 | 1; top: number; bottom: number }): Motif | null {
  const { width: w, height: h, lab, cover, own, first, last } = picture;
  const seen = (x: number, y: number) => y >= 0 && y < h && x >= first[Math.floor(y)] && x <= last[Math.floor(y)];
  const at = (x: number, y: number) => Math.floor(y) * w + clamp(Math.floor(x), 0, w - 1);

  // One turn of samples per ring around a possible middle.
  const colour = new Float32Array(TURNS * RINGS * 3);
  const visible = new Uint8Array(TURNS * RINGS);
  const amount = new Float32Array(TURNS * RINGS);
  const joins = new Uint8Array(TURNS * RINGS);
  const cos = Float32Array.from({ length: TURNS }, (_, i) => Math.cos((i / TURNS) * 2 * Math.PI));
  const sin = Float32Array.from({ length: TURNS }, (_, i) => Math.sin((i / TURNS) * 2 * Math.PI));
  const discWeight = (RINGS * (RINGS + 1) * TURNS) / 2;

  // Where the motif is, on a coarse grid, to tell how much of it a circle holds.
  const coarse: { x: number; y: number }[] = [];
  const grid = Math.max(1, Math.round(w / 64));
  for (let y = 0; y < h; y += grid) for (let x = 0; x < w; x += grid) if (own[y * w + x] && seen(x, y)) coarse.push({ x, y });
  if (coarse.length < 12) return null;

  interface Fit {
    apart: number;
    /** The same, only where the copy would join on. */
    seam: number;
    score: number;
    x: number;
    y: number;
    radius: number;
    mirrored: boolean;
    by: number;
  }
  /** How well the motif matches itself around one middle, or null where it cannot be one. */
  const judge = (x: number, y: number, radius: number): Fit | null => {
    if (y < 0 || y >= h || x < 0 || x >= w) return null;
    // The circle holds the whole cut, and nearly all of the motif.
    if (Math.hypot(edge - x, cut.top - y) > radius * 1.15 || Math.hypot(edge - x, cut.bottom - y) > radius * 1.15) return null;
    const held = coarse.reduce((n, p) => n + (Math.hypot(p.x - x, p.y - y) < radius * 1.06 ? 1 : 0), 0) / coarse.length;
    if (held < 0.78) return null;
    let seenWeight = 0;
    let strange = 0;
    let covered = 0;
    for (let r = 0; r < RINGS; r++)
      for (let i = 0; i < TURNS; i++) {
        const k = r * TURNS + i;
        const reach = (radius * (r + 0.5)) / RINGS;
        const sx = x + cos[i] * reach;
        const sy = y + sin[i] * reach;
        visible[k] = seen(sx, sy) ? 1 : 0;
        if (!visible[k]) continue;
        const from = at(sx, sy);
        seenWeight += r + 1;
        amount[k] = cover[from];
        joins[k] = seen(sx - radius * 0.2, sy) && seen(sx + radius * 0.2, sy) ? 0 : 1;
        covered += (r + 1) * cover[from];
        if (!own[from]) strange += (r + 1) * cover[from];
        for (let c = 0; c < 3; c++) colour[k * 3 + c] = lab[from * 3 + c];
      }
    // Most of the motif has to be there to go by, and some of it has to be missing.
    if (seenWeight < discWeight * 0.5 || seenWeight > discWeight * 0.985 || covered < seenWeight * 0.5 || strange > covered * 0.15) return null;
    // The motif should end at the circle, with background around it.
    let outside = 0;
    let around = 0;
    // It also fills the circle to all sides, or the middle is not its middle.
    const quarters = [0, 1, 2, 3, 4, 5].map(() => ({ n: 0, reached: 0 }));
    for (let i = 0; i < TURNS; i++) {
      const quarter = quarters[Math.floor((i * 6) / TURNS)];
      const k = (RINGS - 3) * TURNS + i;
      if (!visible[k]) continue;
      quarter.n++;
      quarter.reached += amount[k];
    }
    if (quarters.some((q) => q.n > TURNS / 12 && q.reached < q.n * 0.25)) return null;
    for (let i = 0; i < TURNS; i++) {
      const [sx, sy] = [x + cos[i] * radius * 1.1, y + sin[i] * radius * 1.1];
      if (!seen(sx, sy)) continue;
      around++;
      outside += cover[at(sx, sy)];
    }
    if (around < TURNS * 0.25 || outside > around * 0.4) return null;

    let best: Fit | null = null;
    for (const mirrored of [false, true])
      for (let by = mirrored ? 0 : 4; by < (mirrored ? TURNS : TURNS / 2 + 1); by++) {
        let sum = 0;
        let weight = 0;
        let filled = 0;
        let explained = 0;
        let seam = 0;
        let seamWeight = 0;
        let missing = 0;
        for (let r = 0; r < RINGS; r++)
          for (let i = 0; i < TURNS; i++) {
            const k = r * TURNS + i;
            const j = ((mirrored ? by - i : i + by) + 2 * TURNS) % TURNS;
            if (!visible[k]) {
              missing += r + 1;
              if (visible[r * TURNS + j] || (!mirrored && visible[r * TURNS + ((i - by + TURNS) % TURNS)])) filled += r + 1;
              continue;
            }
            if (!visible[r * TURNS + j]) continue;
            // Hand-painted petals are never quite evenly spaced.
            let gap = Infinity;
            for (const n of [0, 1, -1]) {
              const q = r * TURNS + ((j + n + TURNS) % TURNS);
              if (visible[q]) gap = Math.min(gap, Math.hypot(colour[k * 3] - colour[q * 3], colour[k * 3 + 1] - colour[q * 3 + 1], colour[k * 3 + 2] - colour[q * 3 + 2]));
            }
            // Petals have to meet where the copy joins on, and plain background proves nothing.
            const counts = (r + 1) * (joins[k] ? 3 : 1) * (0.25 + 0.75 * Math.max(amount[k], amount[r * TURNS + j]));
            explained += (r + 1) * amount[k];
            sum += counts * Math.min(1, gap / 45);
            weight += counts;
            if (joins[k]) {
              seam += counts * Math.min(1, gap / 45);
              seamWeight += counts;
            }
          }
        if (explained < covered * 0.6 || filled < missing * 0.75) continue;
        const apart = sum / weight;
        const score = apart + 0.35 * (outside / around) - 0.15 * (covered / seenWeight) - 0.1 * held + (mirrored ? 0.03 : 0);
        if (!best || score < best.score) best = { apart, seam: seamWeight ? seam / seamWeight : 1, score, x, y, radius, mirrored, by };
      }
    return best;
  };

  const middle = (cut.top + cut.bottom) / 2;
  const row = clamp(Math.round(middle), 0, h - 1);
  const edge = cut.side ? last[row] : first[row];
  const inward = cut.side ? -1 : 1;
  const rough: Fit[] = [];
  const cutBy = cut.bottom - cut.top;
  const step = Math.max(w / 40, cutBy / 12);
  const far = new Float32Array(coarse.length);
  for (let dx = step; dx < w * 0.8; dx += step)
    for (let y = cut.top - cutBy * 0.6; y <= cut.bottom + cutBy * 0.6; y += step) {
      const x = edge + inward * dx;
      coarse.forEach((p, i) => (far[i] = Math.hypot(p.x - x, p.y - y)));
      far.sort();
      // About as large as the motif itself, give or take a stalk or a leaf.
      for (const share of [0.82, 0.91, 0.98]) {
        const found = judge(x, y, far[Math.floor(far.length * share)] * 1.03);
        if (found && found.apart < 0.45) rough.push(found);
      }
    }
  let best: Fit | null = null;
  for (const start of rough.sort((a, b) => a.score - b.score).slice(0, 4)) {
    let here = start;
    for (let step = start.radius / 14; step > 1.5; step /= 2)
      for (let moved = true, tries = 0; moved && tries < 4; tries++) {
        moved = false;
        for (const [dx, dy, dr] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          const next = judge(here.x + dx * step, here.y + dy * step, here.radius + dr * step);
          if (next && next.score < here.score - 1e-4) [here, moved] = [next, true];
        }
      }
    if (here.apart < 0.25 && here.seam < 0.2 && (!best || here.score < best.score)) best = here;
  }
  if (!best) return null;
  const { x: cx, y: cy, radius, mirrored, by } = best;
  const angle = (by / TURNS) * 2 * Math.PI;
  return {
    x: cx, y: cy, radius,
    source: (x, y) => {
      const [dx, dy] = [x - cx, y - cy];
      const ways = mirrored ? [1] : [1, -1, 2, -2, 3, -3];
      for (const n of ways) {
        const [c, s] = [Math.cos(angle * n), Math.sin(angle * n)];
        const to = mirrored ? { x: cx + c * dx + s * dy, y: cy + s * dx - c * dy } : { x: cx + c * dx - s * dy, y: cy + s * dx + c * dy };
        if (seen(to.x, to.y)) return to;
      }
      return null;
    },
  };
}
