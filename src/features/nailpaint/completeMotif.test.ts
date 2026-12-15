import { describe, expect, it } from "vitest";
import { completeMotif } from "./completeMotif";

const [W, H] = [240, 300];
/** Lightness of a motif at a point, or 0 for background. */
const draw = (shape: (x: number, y: number) => number, last: number) => {
  const cover = new Float32Array(W * H);
  const lab = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const light = shape(x, y);
      const k = y * W + x;
      cover[k] = light ? 1 : 0;
      lab[k * 3] = light || 40;
    }
  return { width: W, height: H, lab, cover, own: Uint8Array.from(cover), first: new Array(H).fill(0), last: new Array(H).fill(last) };
};
const flower = (x: number, y: number) => {
  const [dx, dy] = [x - 150, y - 150];
  const r = Math.hypot(dx, dy);
  if (r < 18) return 70;
  return r < 60 && Math.cos(8 * Math.atan2(dy, dx)) > -0.3 ? 95 : 0;
};

describe("completeMotif", () => {
  it("finishes a flower that the side of the nail cut off", () => {
    const motif = completeMotif(draw(flower, 180), { side: 1, top: 102, bottom: 198 });
    expect(motif).not.toBeNull();
    expect(Math.hypot(motif!.x - 150, motif!.y - 150)).toBeLessThan(8);
    let right = 0;
    let all = 0;
    for (let y = 92; y < 208; y += 2)
      for (let x = 182; x < 209; x += 2) {
        if (Math.hypot(x - motif!.x, y - motif!.y) > motif!.radius) continue;
        const from = motif!.source(x, y);
        all++;
        if (from && !!flower(Math.floor(from.x), Math.floor(from.y)) === !!flower(x, y)) right++;
      }
    expect(right / all).toBeGreaterThan(0.8);
  });

  it("leaves a shape alone that is not the same on both sides", () => {
    const hook = (x: number, y: number) => ((y > 140 && y < 165 && x > 60) || (x > 60 && x < 80 && y > 60 && y < 165) ? 90 : 0);
    expect(completeMotif(draw(hook, 180), { side: 1, top: 141, bottom: 164 })).toBeNull();
  });
});
