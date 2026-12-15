// Pure geometry helpers: image pixels -> card-plane millimetres.

export interface Pt {
  x: number;
  y: number;
}

/** ISO/IEC 7810 ID-1 bank card size in mm. */
export const CARD_W_MM = 85.6;
export const CARD_H_MM = 53.98;

/** Solve A x = b (n x n) by Gaussian elimination with partial pivoting. */
function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) throw new Error("Degenerate point configuration");
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
}

/** Homography H (row-major 3x3, h33 = 1) mapping src[i] -> dst[i]. */
export function computeHomography(src: Pt[], dst: Pt[]): number[] {
  if (src.length !== 4 || dst.length !== 4) throw new Error("Need exactly 4 point pairs");
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinear(A, b);
  return [...h, 1];
}

export function applyHomography(H: number[], p: Pt): Pt {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / w,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / w,
  };
}

/** Order 4 points as [TL, TR, BR, BL] (image coords, y down), robust to rotation. */
export function orderCorners(pts: Pt[]): Pt[] {
  if (pts.length !== 4) throw new Error("Need exactly 4 corners");
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
  const cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  // Increasing atan2 with y down = clockwise on screen.
  const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  for (let i = 1; i < 4; i++) if (sorted[i].x + sorted[i].y < sorted[start].x + sorted[start].y) start = i;
  return [0, 1, 2, 3].map((i) => sorted[(start + i) % 4]);
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

export function isConvexQuad(q: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-9) return false;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

export interface QuadCheck {
  ok: boolean;
  problems: string[];
}

/**
 * Sanity check for ordered corners [TL,TR,BR,BL]: convex, and the long/short side
 * ratio close to a bank card's 1.586 (perspective allowed, so the range is generous).
 */
export function checkCardQuad(ordered: Pt[]): QuadCheck {
  const problems: string[] = [];
  if (!isConvexQuad(ordered)) {
    problems.push("The corners do not form a proper rectangle. Re-tap the four card corners.");
  } else {
    const e1 = (dist(ordered[0], ordered[1]) + dist(ordered[3], ordered[2])) / 2;
    const e2 = (dist(ordered[1], ordered[2]) + dist(ordered[0], ordered[3])) / 2;
    const ratio = Math.max(e1, e2) / Math.max(1e-9, Math.min(e1, e2));
    if (ratio < 1.25 || ratio > 2.1) {
      problems.push("The shape does not look like a bank card. Make sure you tapped the card's corners.");
    }
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Homography from image pixels to card-plane millimetres. Accepts the corners in any
 * order. Handles a card photographed in portrait or landscape.
 */
export function cardToMmHomography(corners: Pt[]): number[] {
  const [tl, tr, br, bl] = orderCorners(corners);
  const top = dist(tl, tr) + dist(bl, br);
  const side = dist(tl, bl) + dist(tr, br);
  const [w, h] = top >= side ? [CARD_W_MM, CARD_H_MM] : [CARD_H_MM, CARD_W_MM];
  return computeHomography(
    [tl, tr, br, bl],
    [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ],
  );
}

/** Distance in mm between two image points through H. */
export function mmDistance(H: number[], a: Pt, b: Pt): number {
  return dist(applyHomography(H, a), applyHomography(H, b));
}
