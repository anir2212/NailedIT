import { describe, it, expect } from "vitest";
import { computeNailPlacements, detectHandFacing, extensionRatio, nailBedSpan, type LandmarkLike } from "./nailGeometry";
import { HandSmoother } from "./handSmoother";

/**
 * Synthetic right hand, back of hand to an (un-mirrored) camera, fingers pointing up:
 * thumb on the image left, pinky on the right. MediaPipe labels such a hand "Right"
 * because it assumes selfie-mirrored input.
 */
function syntheticHand(): LandmarkLike[] {
  const lm: LandmarkLike[] = new Array(21);
  lm[0] = { x: 0.5, y: 0.9, z: 0 };
  // Thumb
  lm[1] = { x: 0.42, y: 0.84, z: 0 };
  lm[2] = { x: 0.36, y: 0.77, z: 0 };
  lm[3] = { x: 0.32, y: 0.7, z: 0 };
  lm[4] = { x: 0.3, y: 0.64, z: 0 };
  const mcpX = [0.4, 0.47, 0.54, 0.61];
  const mcpY = [0.6, 0.58, 0.6, 0.64];
  // Realistic proportions: proximal, middle, distal phalanx lengths per finger.
  const seg = [
    [0.1, 0.06, 0.05],
    [0.11, 0.07, 0.055],
    [0.1, 0.065, 0.052],
    [0.08, 0.045, 0.038],
  ];
  mcpX.forEach((x, f) => {
    const base = 5 + f * 4;
    const y = mcpY[f];
    const [p, m, d] = seg[f];
    lm[base] = { x, y, z: 0 };
    lm[base + 1] = { x, y: y - p, z: 0 };
    lm[base + 2] = { x, y: y - p - m, z: 0 };
    lm[base + 3] = { x, y: y - p - m - d, z: 0 };
  });
  return lm;
}

const mirrorX = (lm: LandmarkLike[]) => lm.map((l) => ({ ...l, x: 1 - l.x }));
const rotate = (lm: LandmarkLike[], a: number, cx = 0.5, cy = 0.5) =>
  lm.map((l) => {
    const dx = l.x - cx;
    const dy = l.y - cy;
    return { ...l, x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
  });

const SIZE = { width: 1000, height: 1000 };

describe("computeNailPlacements", () => {
  it("returns five nails pointing along DIP->TIP", () => {
    const res = computeNailPlacements(syntheticHand(), SIZE, { length: "medium", handedness: "Right", handednessScore: 0.95 });
    expect(res.nails.map((n) => n.finger)).toEqual(["Thumb", "Index", "Middle", "Ring", "Pinky"]);
    const index = res.nails.find((n) => n.finger === "Index")!;
    // Finger points straight up (negative y in image space).
    expect(index.angle).toBeCloseTo(-Math.PI / 2, 5);
    // Thumb tilts up-left.
    const thumb = res.nails.find((n) => n.finger === "Thumb")!;
    expect(thumb.angle).toBeLessThan(-Math.PI / 2);
    expect(thumb.angle).toBeGreaterThan(-Math.PI);
  });

  it("follows hand rotation", () => {
    const a = 0.6;
    const res = computeNailPlacements(rotate(syntheticHand(), a), SIZE, { length: "short" });
    const middle = res.nails.find((n) => n.finger === "Middle")!;
    expect(middle.angle).toBeCloseTo(-Math.PI / 2 + a, 5);
  });

  it("puts the cuticle between DIP and TIP and extends past the fingertip", () => {
    const lm = syntheticHand();
    const res = computeNailPlacements(lm, SIZE, { length: "medium" });
    const index = res.nails.find((n) => n.finger === "Index")!;
    const tipY = lm[8].y * SIZE.height;
    const dipY = lm[7].y * SIZE.height;
    expect(index.cuticle.y).toBeLessThan(dipY); // cuticle past the DIP joint
    expect(index.cuticle.y).toBeGreaterThan(tipY);
    // Bed ends a little past the TIP landmark, then the extension goes further.
    expect(index.cuticle.y - index.baseLength).toBeLessThan(tipY);
    expect(index.freeEdge.y).toBeLessThan(tipY - 0.1 * index.baseLength);
    expect(index.length).toBeCloseTo(index.baseLength * 1.45, 5);
  });

  it("moves the cuticle towards the DIP joint on curled (foreshortened) fingers", () => {
    expect(nailBedSpan("Index", 0.6, 1).start).toBeLessThan(nailBedSpan("Index", 0.85, 1).start);
    expect(nailBedSpan("Index", 0.5, 1).start).toBeCloseTo(nailBedSpan("Index", 0.6, 1).start);
    const flat = nailBedSpan("Middle", 0.9, 1);
    expect(flat.start).toBeGreaterThan(0.3);
    expect(flat.end).toBeGreaterThan(1);
  });

  it("keeps width within a plausible range of the distal segment", () => {
    const lm = syntheticHand();
    // Blow up knuckle spacing (as on curled close-ups): width must stay clamped.
    const wide = lm.map((l, i) => ([5, 9, 13, 17].includes(i) ? { ...l, x: 0.5 + (l.x - 0.5) * 4 } : l));
    const res = computeNailPlacements(wide, SIZE, { length: "short" });
    const mid = res.nails.find((n) => n.finger === "Middle")!;
    const seg = (lm[12].y - lm[11].y) * -SIZE.height;
    expect(mid.width).toBeLessThanOrEqual(seg * 0.75);
  });

  it("drops a thumb nail drawn on top of another finger", () => {
    const lm = syntheticHand();
    lm[3] = { ...lm[7] };
    lm[4] = { ...lm[8] };
    const res = computeNailPlacements(lm, SIZE, { length: "short" });
    expect(res.nails.map((n) => n.finger)).toEqual(["Index", "Middle", "Ring", "Pinky"]);
  });

  it("extension grows with length", () => {
    const lm = syntheticHand();
    const get = (length: "short" | "medium" | "long") =>
      computeNailPlacements(lm, SIZE, { length, shape: "square" }).nails.find((n) => n.finger === "Middle")!;
    const s = get("short");
    const m = get("medium");
    const l = get("long");
    expect(m.length).toBeGreaterThan(s.length);
    expect(l.length).toBeGreaterThan(m.length);
    expect(s.baseLength).toBeCloseTo(l.baseLength);
    // Free edge moves further past the tip.
    expect(l.freeEdge.y).toBeLessThan(m.freeEdge.y);
    expect(m.freeEdge.y).toBeLessThan(s.freeEdge.y);
  });

  it("extensionRatio respects shape minimums", () => {
    expect(extensionRatio("short")).toBeCloseTo(0.15);
    expect(extensionRatio("long", "square")).toBeCloseTo(0.8);
    expect(extensionRatio("short", "stiletto")).toBeGreaterThan(extensionRatio("short", "square"));
    expect(extensionRatio("long", "stiletto")).toBeGreaterThan(0.8);
  });

  it("makes the thumb nail the widest and pinky the narrowest", () => {
    const res = computeNailPlacements(syntheticHand(), SIZE, { length: "short" });
    const w = Object.fromEntries(res.nails.map((n) => [n.finger, n.width]));
    expect(w.Thumb).toBeGreaterThan(w.Index);
    expect(w.Pinky).toBeLessThan(w.Ring);
    expect(w.Middle).toBeGreaterThan(0);
  });

  it("returns no nails for invalid input", () => {
    expect(computeNailPlacements([], SIZE, { length: "short" }).nails).toHaveLength(0);
    expect(computeNailPlacements(syntheticHand(), { width: 0, height: 0 }, { length: "short" }).nails).toHaveLength(0);
  });
});

describe("back-of-hand detection", () => {
  it("detects back of hand for the MediaPipe label", () => {
    expect(detectHandFacing(syntheticHand(), SIZE, "Right", 0.9)).toBe("back");
    const res = computeNailPlacements(syntheticHand(), SIZE, { length: "short", handedness: "Right", handednessScore: 0.9 });
    expect(res.backOfHand).toBe(true);
  });

  it("detects palm when the label disagrees with the geometry", () => {
    expect(detectHandFacing(syntheticHand(), SIZE, "Left", 0.9)).toBe("palm");
    const res = computeNailPlacements(syntheticHand(), SIZE, { length: "short", handedness: "Left", handednessScore: 0.9 });
    expect(res.backOfHand).toBe(false);
  });

  it("is consistent under mirroring (label flips with the image)", () => {
    expect(detectHandFacing(mirrorX(syntheticHand()), SIZE, "Left", 0.9)).toBe("back");
    expect(detectHandFacing(mirrorX(syntheticHand()), SIZE, "Right", 0.9)).toBe("palm");
  });

  it("works when the hand points down", () => {
    expect(detectHandFacing(rotate(syntheticHand(), Math.PI), SIZE, "Right", 0.9)).toBe("back");
  });

  it("is unknown without a confident label, and still draws", () => {
    expect(detectHandFacing(syntheticHand(), SIZE, undefined)).toBe("unknown");
    expect(detectHandFacing(syntheticHand(), SIZE, "Right", 0.2)).toBe("unknown");
    expect(computeNailPlacements(syntheticHand(), SIZE, { length: "short" }).backOfHand).toBe(true);
  });
});

describe("HandSmoother", () => {
  it("keeps the hand id and debounces palm flips", () => {
    const sm = new HandSmoother({ flipFrames: 3 });
    const back = computeNailPlacements(syntheticHand(), SIZE, { length: "short", handedness: "Right", handednessScore: 0.9 });
    const palm = { ...back, facing: "palm" as const, backOfHand: false };
    const wrist = [{ x: 500, y: 900 }];
    const a = sm.update([back], wrist, 0);
    const b = sm.update([palm], wrist, 0.05);
    expect(b[0].id).toBe(a[0].id);
    expect(b[0].backOfHand).toBe(true); // one palm frame isn't enough
    sm.update([palm], wrist, 0.1);
    const d = sm.update([palm], wrist, 0.15);
    expect(d[0].backOfHand).toBe(false);
  });

  it("forgets hands after a gap", () => {
    const sm = new HandSmoother({ maxGap: 0.3 });
    const hand = computeNailPlacements(syntheticHand(), SIZE, { length: "short" });
    const a = sm.update([hand], [{ x: 500, y: 900 }], 0);
    const b = sm.update([hand], [{ x: 500, y: 900 }], 1);
    expect(b[0].id).not.toBe(a[0].id);
  });
});
