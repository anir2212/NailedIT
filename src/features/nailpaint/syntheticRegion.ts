/**
 * Synthesises a NailRegion from flat catalogue art -- no hand, no photo to
 * segment -- so that `buildDesignAtlas` (atlas.ts) can run on catalogue
 * `NailArt` exactly the way it runs on a real inspiration photo today.
 *
 * This is Branch B of docs/AR_DESIGN_TRANSFER.md's "input-format gap, and a
 * concrete way to close it" section. It invents no detail the flat art
 * doesn't already have: it only gives the existing canonical-space warp
 * (swatch.ts's `extractSwatch`, driven by atlas.ts) a real nail-shaped mask
 * to resample through, instead of treating the whole image as a rectangle.
 *
 * Declared orientation convention (an assumption, not a measurement -- see
 * docs/AR_DESIGN_TRANSFER.md): the art's own vertical axis is cuticle at the
 * bottom edge, tip at the top. `vision/nailShapes.ts`'s `traceNailShape`
 * draws the opposite way round in its own local box (its own header
 * comment: "y = 0 is the cuticle end, y = h the free edge"), so the
 * flattened polygon is mirrored vertically here to match this module's
 * declared art-space convention before it is rasterised.
 *
 * Pure geometry only -- no canvas, no DOM. `traceNailShape` already accepts
 * any `PathSink` (proved by `nailShapes.test.ts`'s own recorder sink run
 * under vitest/jsdom), so instead of driving a `Path2D` through a
 * `CanvasRenderingContext2D` (which needs a real browser) this flattens the
 * same path commands straight into a polygon and fills it with a plain
 * scanline rasteriser. That is what keeps this file fully unit-testable
 * without a DOM, per this change's instructions -- there is no canvas call
 * left to isolate behind a wrapper.
 */
import { SHAPE_WIDTH_SCALE, traceNailShape, type PathSink } from "@/features/vision/nailShapes";
import type { NailShape } from "@/types/nails";
import type { Vec } from "./geometry";
import type { NailRegion } from "./segment";

/** Segments used to flatten each quadratic/cubic curve into line pieces. */
const CURVE_STEPS = 32;

/** Below this, a target size is treated as degenerate rather than rasterised. */
const MIN_DIM = 2;

/**
 * Flattens `traceNailShape`'s path commands into a polygon, in the shape's
 * own local box convention (y = 0 cuticle, y = h free edge/tip -- see
 * nailShapes.ts), scaled to a `w` x `h` box with `w` first widened to
 * `scale` so the silhouette's true widest span (not just its box) reaches
 * the requested width. One polygon per shape; `traceNailShape` draws a
 * single closed outline for all seven catalogue shapes.
 */
function flattenShapeBox(shape: NailShape, w: number, h: number): Vec[] {
  const pts: Vec[] = [];
  let cur: Vec = { x: 0, y: 0 };
  const push = (x: number, y: number) => {
    cur = { x, y };
    pts.push(cur);
  };
  const sink: PathSink = {
    moveTo: (x, y) => push(x, y),
    lineTo: (x, y) => push(x, y),
    quadraticCurveTo: (cx, cy, x, y) => {
      const p0 = cur;
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
        const mt = 1 - t;
        pts.push({
          x: mt * mt * p0.x + 2 * mt * t * cx + t * t * x,
          y: mt * mt * p0.y + 2 * mt * t * cy + t * t * y,
        });
      }
      cur = { x, y };
    },
    bezierCurveTo: (c1x, c1y, c2x, c2y, x, y) => {
      const p0 = cur;
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
        const mt = 1 - t;
        const mt2 = mt * mt;
        const t2 = t * t;
        pts.push({
          x: mt2 * mt * p0.x + 3 * mt2 * t * c1x + 3 * mt * t2 * c2x + t2 * t * x,
          y: mt2 * mt * p0.y + 3 * mt2 * t * c1y + 3 * mt * t2 * c2y + t2 * t * y,
        });
      }
      cur = { x, y };
    },
    closePath: () => {
      /* the polygon is implicitly closed by the scanline rasteriser */
    },
  };
  traceNailShape(sink, shape, w, h);
  return pts;
}

/** Even-odd scanline fill of a closed polygon into a `w` x `h` 0/255 buffer. */
function rasterizePolygon(poly: Vec[], w: number, h: number): Uint8Array {
  const data = new Uint8Array(w * h);
  if (poly.length < 3) return data;
  const n = poly.length;
  for (let y = 0; y < h; y++) {
    const py = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      if (a.y === b.y) continue;
      const crosses = (a.y <= py && b.y > py) || (b.y <= py && a.y > py);
      if (!crosses) continue;
      const t = (py - a.y) / (b.y - a.y);
      xs.push(a.x + t * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.max(0, Math.round(xs[i]));
      const x1 = Math.min(w, Math.round(xs[i + 1]));
      for (let x = x0; x < x1; x++) data[y * w + x] = 255;
    }
  }
  return data;
}

export interface SyntheticMask {
  x0: number;
  y0: number;
  w: number;
  h: number;
  data: Uint8Array;
}

/**
 * Rasterises `shape`'s true nail silhouette into a `w` x `h` 0/255 mask
 * (origin at (0, 0), matching the art image's own bounding box), oriented
 * per this module's declared convention: tip at the top (small y), cuticle
 * at the bottom (large y). Returns `null` for a degenerate (non-finite,
 * zero or negative) size instead of silently producing an empty buffer.
 */
export function rasterizeNailSilhouette(shape: NailShape, w: number, h: number): SyntheticMask | null {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < MIN_DIM || h < MIN_DIM) return null;
  const W = Math.round(w);
  const H = Math.round(h);
  // traceNailShape's own local box has cuticle at y = 0 and the free edge
  // (tip) at y = h; mirror vertically so the final mask matches this
  // module's declared art-space convention (cuticle bottom, tip top).
  const raw = flattenShapeBox(shape, W, H);
  const mirrored = raw.map((p) => ({ x: p.x, y: H - p.y }));
  const data = rasterizePolygon(mirrored, W, H);
  return { x0: 0, y0: 0, w: W, h: H, data };
}

/** The widest row span (in pixels) of a 0/255 mask; 0 for an empty mask. */
export function widestSpan(mask: SyntheticMask): number {
  let widest = 0;
  for (let y = 0; y < mask.h; y++) {
    let minX = -1;
    let maxX = -1;
    for (let x = 0; x < mask.w; x++) {
      if (!mask.data[y * mask.w + x]) continue;
      if (minX < 0) minX = x;
      maxX = x;
    }
    if (minX >= 0) widest = Math.max(widest, maxX - minX + 1);
  }
  return widest;
}

/**
 * Synthesises a complete `NailRegion` for flat catalogue art of size
 * `imgW` x `imgH`, for the user's chosen `shape` -- Branch B of the
 * input-format-gap proposal. `u`, `cuticle` and `tip` follow the declared
 * art-space convention (cuticle bottom, tip top; see module doc comment);
 * `width` is the rasterised silhouette's widest row span, scaled by
 * `SHAPE_WIDTH_SCALE` the same way `renderer2d.ts` already scales a nail's
 * box width for shapes that are narrower at the base than at their widest
 * point. `method` is `"synthetic"` so a caller can never mistake this for a
 * region that came from detecting a real nail.
 *
 * Returns `null` for a degenerate size, or when the rasterised silhouette
 * is empty (so a synthetic region is never silently handed to the
 * curvature pipeline with an unusable zero-area mask).
 */
export function synthesizeNailRegion(shape: NailShape, imgW: number, imgH: number): NailRegion | null {
  const mask = rasterizeNailSilhouette(shape, imgW, imgH);
  if (!mask) return null;
  const rawWidth = widestSpan(mask);
  if (rawWidth <= 0) return null;
  const width = rawWidth * (SHAPE_WIDTH_SCALE[shape] ?? 1);
  return {
    u: { x: 0, y: -1 },
    cuticle: { x: mask.w / 2, y: mask.h },
    tip: { x: mask.w / 2, y: 0 },
    width,
    mask,
    method: "synthetic",
  };
}
