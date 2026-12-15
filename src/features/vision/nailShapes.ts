/**
 * Nail outlines. Each shape is traced in a box of width `w` and height `h`
 * with (0,0) at the top-left: y = 0 is the cuticle end, y = h the free edge.
 * With w = h = 1 this is the unit box. Tip curves are sized relative to the
 * width (not the height), so a "round" tip stays round on long nails.
 */
import type { NailShape } from "@/types/nails";

/** Subset of CanvasPath used here (implemented by Path2D and CanvasRenderingContext2D). */
export type PathSink = Pick<CanvasPath, "moveTo" | "lineTo" | "quadraticCurveTo" | "bezierCurveTo" | "closePath">;

/** Some shapes are narrower at the base; renderers can widen their box by this factor. */
export const SHAPE_WIDTH_SCALE: Partial<Record<NailShape, number>> = {
  flare: 1.15,
};

const KAPPA = 0.5523;

export function traceNailShape(p: PathSink, shape: NailShape, w: number, h: number, ox = 0, oy = 0): void {
  const X = (fx: number) => ox + fx * w; // fraction of width
  const Y = (y: number) => oy + y; // absolute y
  const H = h;
  const cut = Math.min(0.32 * w, 0.22 * h); // cuticle arc depth

  // Cuticle: a convex arc from left to right whose apex sits at y = 0.
  const cuticle = (l: number, r: number) => {
    p.moveTo(X(l), Y(cut));
    p.bezierCurveTo(X(l), Y(-cut / 3), X(r), Y(-cut / 3), X(r), Y(cut));
  };

  switch (shape) {
    case "square": {
      const r = Math.min(0.05 * w, 0.05 * h);
      cuticle(0.03, 0.97);
      p.lineTo(X(1), Y(H - r));
      p.quadraticCurveTo(X(1), Y(H), X(1) - r, Y(H));
      p.lineTo(X(0) + r, Y(H));
      p.quadraticCurveTo(X(0), Y(H), X(0), Y(H - r));
      break;
    }
    case "squoval": {
      const r = Math.min(0.24 * w, 0.3 * h);
      cuticle(0.03, 0.97);
      p.lineTo(X(1), Y(H - r));
      p.quadraticCurveTo(X(1), Y(H), X(1) - r, Y(H));
      p.lineTo(X(0) + r, Y(H));
      p.quadraticCurveTo(X(0), Y(H), X(0), Y(H - r));
      break;
    }
    case "round": {
      const r = Math.min(0.5 * w, 0.45 * h);
      const k = KAPPA * r;
      cuticle(0.03, 0.97);
      p.lineTo(X(1), Y(H - r));
      p.bezierCurveTo(X(1), Y(H - r + k), X(0.5) + k * (w / 2 / r), Y(H), X(0.5), Y(H));
      p.bezierCurveTo(X(0.5) - k * (w / 2 / r), Y(H), X(0), Y(H - r + k), X(0), Y(H - r));
      break;
    }
    case "oval": {
      const d = Math.min(0.85 * w, 0.55 * h);
      cuticle(0.04, 0.96);
      p.lineTo(X(0.99), Y(H - d));
      p.bezierCurveTo(X(0.99), Y(H - d * 0.3), X(0.78), Y(H), X(0.5), Y(H));
      p.bezierCurveTo(X(0.22), Y(H), X(0.01), Y(H - d * 0.3), X(0.01), Y(H - d));
      break;
    }
    case "almond": {
      const d = Math.min(1.15 * w, 0.62 * h);
      cuticle(0.04, 0.96);
      p.lineTo(X(1), Y(H - d));
      p.bezierCurveTo(X(1), Y(H - d * 0.42), X(0.64), Y(H - 0.06 * w), X(0.5), Y(H));
      p.bezierCurveTo(X(0.36), Y(H - 0.06 * w), X(0), Y(H - d * 0.42), X(0), Y(H - d));
      break;
    }
    case "stiletto": {
      const d = Math.min(1.9 * w, 0.72 * h);
      cuticle(0.04, 0.96);
      p.lineTo(X(1), Y(H - d));
      p.bezierCurveTo(X(1), Y(H - d * 0.55), X(0.58), Y(H - 0.18 * w), X(0.5), Y(H));
      p.bezierCurveTo(X(0.42), Y(H - 0.18 * w), X(0), Y(H - d * 0.55), X(0), Y(H - d));
      break;
    }
    case "coffin": {
      const d = Math.min(1.3 * w, 0.6 * h);
      const r = 0.04 * w;
      cuticle(0.03, 0.97);
      p.lineTo(X(1), Y(H - d));
      p.lineTo(X(0.75), Y(H - r));
      p.quadraticCurveTo(X(0.74), Y(H), X(0.71), Y(H));
      p.lineTo(X(0.29), Y(H));
      p.quadraticCurveTo(X(0.26), Y(H), X(0.25), Y(H - r));
      p.lineTo(X(0), Y(H - d));
      break;
    }
    case "ballerina": {
      const d = Math.min(1.4 * w, 0.62 * h);
      cuticle(0.03, 0.97);
      p.lineTo(X(1), Y(H - d));
      p.bezierCurveTo(X(1), Y(H - d * 0.35), X(0.72), Y(H - 0.2 * w), X(0.67), Y(H));
      p.lineTo(X(0.33), Y(H));
      p.bezierCurveTo(X(0.28), Y(H - 0.2 * w), X(0), Y(H - d * 0.35), X(0), Y(H - d));
      break;
    }
    case "lipstick": {
      const s = Math.min(0.8 * w, 0.45 * h); // drop of the slant
      cuticle(0.03, 0.97);
      p.lineTo(X(1), Y(H - 0.06 * w));
      p.quadraticCurveTo(X(1), Y(H), X(0.9), Y(H));
      p.lineTo(X(0.08), Y(H - s + 0.06 * w));
      p.quadraticCurveTo(X(0), Y(H - s), X(0), Y(H - s - 0.08 * w));
      break;
    }
    case "flare": {
      const r = 0.04 * w;
      cuticle(0.13, 0.87);
      p.bezierCurveTo(X(0.87), Y(H * 0.55), X(1), Y(H * 0.72), X(1), Y(H - r));
      p.quadraticCurveTo(X(1), Y(H), X(1) - r, Y(H));
      p.lineTo(X(0) + r, Y(H));
      p.quadraticCurveTo(X(0), Y(H), X(0), Y(H - r));
      p.bezierCurveTo(X(0), Y(H * 0.72), X(0.13), Y(H * 0.55), X(0.13), Y(cut));
      break;
    }
    default: {
      // Unknown shape id: fall back to oval.
      traceNailShape(p, "oval", w, h, ox, oy);
      return;
    }
  }
  p.closePath();
}

/** Build a Path2D for a shape (browser only). */
export function createNailPath(shape: NailShape, w: number, h: number, ox = 0, oy = 0): Path2D {
  const path = new Path2D();
  traceNailShape(path, shape, w, h, ox, oy);
  return path;
}
