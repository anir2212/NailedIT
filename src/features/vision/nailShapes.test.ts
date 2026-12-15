import { describe, it, expect } from "vitest";
import { NAIL_SHAPES } from "@/types/nails";
import { traceNailShape, type PathSink } from "./nailShapes";

/** Records the end points of every path command. */
function recorder() {
  const pts: [number, number][] = [];
  let closed = false;
  const sink: PathSink = {
    moveTo: (x, y) => void pts.push([x, y]),
    lineTo: (x, y) => void pts.push([x, y]),
    quadraticCurveTo: (_cx, _cy, x, y) => void pts.push([x, y]),
    bezierCurveTo: (_a, _b, _c, _d, x, y) => void pts.push([x, y]),
    closePath: () => {
      closed = true;
    },
  };
  return { sink, pts, isClosed: () => closed };
}

describe("traceNailShape", () => {
  it.each(NAIL_SHAPES)("%s stays inside its box, reaches the free edge and closes", (shape) => {
    const r = recorder();
    traceNailShape(r.sink, shape, 1, 1.6);
    expect(r.isClosed()).toBe(true);
    for (const [x, y] of r.pts) {
      expect(x).toBeGreaterThanOrEqual(-1e-9);
      expect(x).toBeLessThanOrEqual(1 + 1e-9);
      expect(y).toBeGreaterThanOrEqual(-1e-9);
      expect(y).toBeLessThanOrEqual(1.6 + 1e-9);
    }
    const maxY = Math.max(...r.pts.map((p) => p[1]));
    expect(maxY).toBeCloseTo(1.6, 5);
  });

  it("produces distinct outlines for every shape", () => {
    const sigs = NAIL_SHAPES.map((s) => {
      const r = recorder();
      traceNailShape(r.sink, s, 1, 1.6);
      return JSON.stringify(r.pts.map(([x, y]) => [x.toFixed(3), y.toFixed(3)]));
    });
    expect(new Set(sigs).size).toBe(NAIL_SHAPES.length);
  });

  it("applies the offset", () => {
    const r = recorder();
    traceNailShape(r.sink, "square", 10, 20, 100, 200);
    expect(Math.min(...r.pts.map((p) => p[0]))).toBeGreaterThanOrEqual(100);
    expect(Math.min(...r.pts.map((p) => p[1]))).toBeGreaterThanOrEqual(200);
  });
});
