// Finds the exact outline of a nail with OpenCV GrabCut (classic computer
// vision, no AI). It is seeded either by hand-landmark geometry (customer's
// hand) or by a tap on the nail (inspiration photo).

import type { CV } from "./opencv";
import { add, clamp, dot, len, norm, orientAxis, perp, scale, sub, type Vec } from "./geometry";

export interface NailPrior {
  /** Approximate cuticle point. */
  cuticle: Vec;
  /** Approximate fingertip / free-edge point. */
  tip: Vec;
  /** Approximate nail width in px. */
  width: number;
}

export interface NailRegion {
  /** Unit axis from cuticle towards the free edge. */
  u: Vec;
  cuticle: Vec;
  tip: Vec;
  /** Typical nail width in px. */
  width: number;
  /** Binary mask (0/255) over the bounding box (x0, y0, w, h) in image pixels. */
  mask: { x0: number; y0: number; w: number; h: number; data: Uint8Array };
  /**
   * "grabcut" when the outline was found, "fallback" when the prior ellipse
   * was used, "synthetic" when the region was never detected at all but
   * generated from a catalogue `NailShape` silhouette over flat art with no
   * hand in it (see syntheticRegion.ts's `synthesizeNailRegion`).
   */
  method: "grabcut" | "fallback" | "synthetic";
}

const GC_BGD = 0;
const GC_FGD = 1;
const GC_PR_BGD = 2;
const GC_PR_FGD = 3;

const toDeg = (u: Vec) => (Math.atan2(u.y, u.x) * 180) / Math.PI;

/** Rotated rectangle polygon (for filling the init mask). */
const rectPoly = (from: Vec, to: Vec, halfWidth: number): Vec[] => {
  const u = norm(sub(to, from));
  const n = scale(perp(u), halfWidth);
  return [add(from, n), add(to, n), sub(to, n), sub(from, n)];
};

/** Reads the cuticle/tip/width of a binary mask along axis `u`. */
export function measureMask(
  mask: NailRegion["mask"],
  uHint: Vec,
): { u: Vec; cuticle: Vec; tip: Vec; width: number; area: number; centroid: Vec } | null {
  const { x0, y0, w, h, data } = mask;
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[y * w + x]) {
        n++;
        sx += x;
        sy += y;
      }
  if (n < 20) return null;
  const cx = sx / n;
  const cy = sy / n;
  // Principal axis of the mask.
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[y * w + x]) {
        const dx = x - cx;
        const dy = y - cy;
        sxx += dx * dx;
        syy += dy * dy;
        sxy += dx * dy;
      }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let u = { x: Math.cos(theta), y: Math.sin(theta) };
  // Short, wide nails: the principal axis can be across the nail; trust the hint then.
  const elong = (sxx + syy + Math.hypot(sxx - syy, 2 * sxy)) / Math.max(1e-6, sxx + syy - Math.hypot(sxx - syy, 2 * sxy));
  if (elong < 1.6) u = norm(uHint);
  u = orientAxis(u, uHint);
  const nrm = perp(u);

  let sMin = Infinity;
  let sMax = -Infinity;
  const bins = new Map<number, [number, number]>();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[y * w + x]) {
        const d = { x: x - cx, y: y - cy };
        const s = dot(d, u);
        const t = dot(d, nrm);
        sMin = Math.min(sMin, s);
        sMax = Math.max(sMax, s);
        const k = Math.round(s);
        const b = bins.get(k);
        if (b) {
          b[0] = Math.min(b[0], t);
          b[1] = Math.max(b[1], t);
        } else bins.set(k, [t, t]);
      }
  const widths = [...bins.values()].map(([a, b]) => b - a + 1).sort((a, b) => a - b);
  const width = widths[Math.floor(widths.length * 0.85)] ?? 0;
  const c = { x: cx + x0, y: cy + y0 };
  return { u, cuticle: add(c, scale(u, sMin)), tip: add(c, scale(u, sMax)), width, area: n, centroid: c };
}

/** Ellipse mask used when GrabCut fails. */
function ellipseMask(prior: NailPrior, imgW: number, imgH: number): NailRegion["mask"] {
  const u = norm(sub(prior.tip, prior.cuticle));
  const L = len(sub(prior.tip, prior.cuticle));
  const c = scale(add(prior.cuticle, prior.tip), 0.5);
  const R = Math.max(L, prior.width);
  const x0 = Math.max(0, Math.floor(c.x - R));
  const y0 = Math.max(0, Math.floor(c.y - R));
  const w = Math.min(imgW, Math.ceil(c.x + R)) - x0;
  const h = Math.min(imgH, Math.ceil(c.y + R)) - y0;
  const data = new Uint8Array(w * h);
  const n = perp(u);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = { x: x + x0 - c.x, y: y + y0 - c.y };
      const s = dot(d, u) / (L / 2);
      const t = dot(d, n) / (prior.width / 2);
      if (s * s + t * t <= 1) data[y * w + x] = 255;
    }
  return { x0, y0, w, h, data };
}

/**
 * Outline the nail described roughly by `prior`. `src` is an RGB cv.Mat of the
 * whole image (create once with `imageToRgbMat`).
 */
export function segmentNail(cv: CV, src: CV, prior: NailPrior, iterations = 5): NailRegion {
  const imgW: number = src.cols;
  const imgH: number = src.rows;
  const u = norm(sub(prior.tip, prior.cuticle));
  const L = Math.max(4, len(sub(prior.tip, prior.cuticle)));
  const W = Math.max(4, prior.width);
  const c = scale(add(prior.cuticle, prior.tip), 0.5);

  const R = Math.max(L, W) * 1.5 + 8;
  const x0 = Math.max(0, Math.floor(c.x - R));
  const y0 = Math.max(0, Math.floor(c.y - R));
  const w = Math.min(imgW, Math.ceil(c.x + R)) - x0;
  const h = Math.min(imgH, Math.ceil(c.y + R)) - y0;

  const fallback = (): NailRegion => {
    const mask = ellipseMask(prior, imgW, imgH);
    return { u, cuticle: prior.cuticle, tip: prior.tip, width: W, mask, method: "fallback" };
  };
  if (w < 12 || h < 12) return fallback();

  const local = (p: Vec) => ({ x: p.x - x0, y: p.y - y0 });
  const roi = src.roi(new cv.Rect(x0, y0, w, h));
  const crop = roi.clone();
  roi.delete();
  const gc = new cv.Mat(h, w, cv.CV_8UC1, new cv.Scalar(GC_BGD));
  const bgd = new cv.Mat();
  const fgd = new cv.Mat();
  const tmp: CV[] = [];

  try {
    // Finger strip (skin + nail): "probably background".
    const strip = rectPoly(local(sub(prior.cuticle, scale(u, L * 0.9))), local(add(prior.tip, scale(u, L * 0.35))), W * 0.85);
    const pts = cv.matFromArray(4, 1, cv.CV_32SC2, strip.flatMap((p) => [Math.round(p.x), Math.round(p.y)]));
    const vec = new cv.MatVector();
    vec.push_back(pts);
    cv.fillPoly(gc, vec, new cv.Scalar(GC_PR_BGD));
    tmp.push(pts, vec);
    // Skin well below the cuticle is definitely not nail.
    const below = rectPoly(local(sub(prior.cuticle, scale(u, L * 0.9))), local(sub(prior.cuticle, scale(u, L * 0.18))), W * 0.9);
    const pts2 = cv.matFromArray(4, 1, cv.CV_32SC2, below.flatMap((p) => [Math.round(p.x), Math.round(p.y)]));
    const vec2 = new cv.MatVector();
    vec2.push_back(pts2);
    cv.fillPoly(gc, vec2, new cv.Scalar(GC_BGD));
    tmp.push(pts2, vec2);

    const lc = local(c);
    const centre = new cv.Point(Math.round(lc.x), Math.round(lc.y));
    // Nail ellipse: "probably nail".
    cv.ellipse(gc, centre, new cv.Size(Math.round(L * 0.55), Math.round(W * 0.47)), toDeg(u), 0, 360, new cv.Scalar(GC_PR_FGD), -1);
    // Core: "definitely nail".
    cv.ellipse(gc, centre, new cv.Size(Math.max(2, Math.round(L * 0.22)), Math.max(2, Math.round(W * 0.16))), toDeg(u), 0, 360, new cv.Scalar(GC_FGD), -1);

    cv.grabCut(crop, gc, new cv.Rect(0, 0, 1, 1), bgd, fgd, iterations, cv.GC_INIT_WITH_MASK);

    const bin = new cv.Mat(h, w, cv.CV_8UC1, new cv.Scalar(0));
    tmp.push(bin);
    // Keep the result within a generous margin of the expected nail.
    const nrm = perp(u);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const v = gc.data[i];
        if (v !== GC_FGD && v !== GC_PR_FGD) continue;
        const d = { x: x + x0 - c.x, y: y + y0 - c.y };
        const a = dot(d, u) / (L * 0.62);
        const b = dot(d, nrm) / (W * 0.65);
        if (a * a + b * b <= 1) bin.data[i] = 255;
      }
    const k = Math.max(1, Math.round(W / 14));
    const kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(2 * k + 1, 2 * k + 1));
    tmp.push(kernel);
    cv.morphologyEx(bin, bin, cv.MORPH_OPEN, kernel);
    cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, kernel);

    // Keep the outer contour that holds the nail centre, filled (removes glare holes).
    const contours = new cv.MatVector();
    const hier = new cv.Mat();
    tmp.push(contours, hier);
    cv.findContours(bin, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < contours.size(); i++) {
      const cnt = contours.get(i);
      const inside = cv.pointPolygonTest(cnt, new cv.Point(lc.x, lc.y), true);
      const area = cv.contourArea(cnt);
      const score = (inside >= -W * 0.15 ? 1e9 : 0) + area;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
      cnt.delete();
    }
    if (best < 0) return fallback();
    const filled = new cv.Mat(h, w, cv.CV_8UC1, new cv.Scalar(0));
    tmp.push(filled);
    cv.drawContours(filled, contours, best, new cv.Scalar(255), -1);
    const mask = { x0, y0, w, h, data: new Uint8Array(filled.data) };

    const m = measureMask(mask, u);
    const priorArea = (Math.PI * L * W) / 4;
    if (!m || m.area < priorArea * 0.3 || m.area > priorArea * 2.4) return fallback();
    return { u: m.u, cuticle: m.cuticle, tip: m.tip, width: m.width, mask, method: "grabcut" };
  } catch {
    return fallback();
  } finally {
    crop.delete();
    gc.delete();
    bgd.delete();
    fgd.delete();
    tmp.forEach((m) => m.delete());
  }
}

/**
 * Inspiration photos: the customer taps a nail. A colour flood-fill from the
 * tap estimates its size and direction, then GrabCut refines the outline.
 */
export function segmentNailFromTap(cv: CV, src: CV, tap: Vec, axisHint?: Vec | null): NailRegion | null {
  const imgW: number = src.cols;
  const imgH: number = src.rows;
  const blurred = new cv.Mat();
  cv.GaussianBlur(src, blurred, new cv.Size(7, 7), 0);
  try {
    const maxArea = imgW * imgH * 0.06;
    for (const tol of [26, 18, 12, 8]) {
      const mask = new cv.Mat(imgH + 2, imgW + 2, cv.CV_8UC1, new cv.Scalar(0));
      const flags = 4 | cv.FLOODFILL_FIXED_RANGE | cv.FLOODFILL_MASK_ONLY | (255 << 8);
      const rect = new cv.Rect();
      cv.floodFill(blurred, mask, new cv.Point(Math.round(tap.x), Math.round(tap.y)), new cv.Scalar(0, 0, 0), rect, new cv.Scalar(tol, tol, tol), new cv.Scalar(tol, tol, tol), flags);
      const bw = rect.width;
      const bh = rect.height;
      if (bw * bh > maxArea || bw < 6 || bh < 6) {
        mask.delete();
        continue;
      }
      const data = new Uint8Array(bw * bh);
      for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++) data[y * bw + x] = mask.ucharPtr(y + rect.y + 1, x + rect.x + 1)[0] ? 255 : 0;
      mask.delete();
      const m = measureMask({ x0: rect.x, y0: rect.y, w: bw, h: bh, data }, axisHint ?? { x: 0, y: -1 });
      if (!m) continue;
      // Flood fill misses glare and glitter, so grow the estimate a little.
      const along = len(sub(m.tip, m.cuticle)) * 1.08 + 4;
      const width = clamp(m.width * 1.1 + 2, along * 0.35, along * 1.2);
      const u = orientAxis(m.u, axisHint);
      const prior: NailPrior = {
        cuticle: sub(m.centroid, scale(u, along / 2)),
        tip: add(m.centroid, scale(u, along / 2)),
        width,
      };
      const region = segmentNail(cv, src, prior);
      return { ...region, u: orientAxis(region.u, u) };
    }
    return null;
  } finally {
    blurred.delete();
  }
}

/** RGBA ImageData -> RGB cv.Mat (caller deletes). */
export function imageToRgbMat(cv: CV, img: ImageData): CV {
  const rgba = cv.matFromImageData(img);
  const rgb = new cv.Mat();
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
  rgba.delete();
  return rgb;
}

/**
 * Inspiration photos: the customer taps the base (cuticle) and then the tip of
 * a nail. Two taps give the nail's size and direction, so the outline can't
 * spread onto similar-coloured skin.
 */
export function segmentNailFromTaps(cv: CV, src: CV, base: Vec, tip: Vec): NailRegion {
  const L = Math.max(4, len(sub(tip, base)));
  const u = norm(sub(tip, base));
  const found = segmentNail(cv, src, { cuticle: base, tip, width: L * 0.68 });
  // The taps are the truth for position and length; the outline only refines width.
  const width = clamp(found.method === "grabcut" ? found.width : L * 0.68, L * 0.55, L * 0.9);
  return { u, cuticle: base, tip, width, mask: roundedNailMask(base, tip, width, src.cols, src.rows), method: found.method };
}

/** Rounded-rectangle ("squircle") nail mask between two points. */
export function roundedNailMask(cuticle: Vec, tip: Vec, width: number, imgW: number, imgH: number): NailRegion["mask"] {
  const u = norm(sub(tip, cuticle));
  const n = perp(u);
  const L = len(sub(tip, cuticle));
  const c = scale(add(cuticle, tip), 0.5);
  const R = Math.max(L, width) / 2 + 2;
  const x0 = Math.max(0, Math.floor(c.x - R));
  const y0 = Math.max(0, Math.floor(c.y - R));
  const w = Math.max(1, Math.min(imgW, Math.ceil(c.x + R)) - x0);
  const h = Math.max(1, Math.min(imgH, Math.ceil(c.y + R)) - y0);
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = { x: x + x0 - c.x, y: y + y0 - c.y };
      const a = dot(d, u) / (L / 2);
      const b = dot(d, n) / (width / 2);
      if (a ** 4 + b ** 4 <= 1) data[y * w + x] = 255;
    }
  return { x0, y0, w, h, data };
}
