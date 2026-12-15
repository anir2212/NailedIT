/**
 * Pure geometry: MediaPipe hand landmarks -> per-finger nail placement.
 *
 * Landmark indices (MediaPipe Hands):
 *  0 wrist | thumb 1 CMC, 2 MCP, 3 IP, 4 TIP | index 5 MCP, 6 PIP, 7 DIP, 8 TIP
 *  middle 9-12 | ring 13-16 | pinky 17-20
 */
import type { Finger, NailLength, NailShape } from "@/types/nails";

export interface LandmarkLike {
  x: number;
  y: number;
  z?: number;
}

export interface ImageSize {
  width: number;
  height: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export type HandFacing = "back" | "palm" | "unknown";

export interface NailPlacement {
  finger: Finger;
  /** Centre of the full nail (bed + extension), in pixels. */
  center: Vec2;
  /** Cuticle end of the nail, in pixels. */
  cuticle: Vec2;
  /** Free edge (end of the extension), in pixels. */
  freeEdge: Vec2;
  /** Direction cuticle -> free edge, radians (atan2 in image space, y down). */
  angle: number;
  /** Nail width in pixels. */
  width: number;
  /** Total nail length (bed + extension) in pixels. */
  length: number;
  /** Nail bed length (cuticle -> fingertip) in pixels. */
  baseLength: number;
}

export interface HandNails {
  facing: HandFacing;
  /** True when nails should be drawn (back of hand towards the camera, or undecidable). */
  backOfHand: boolean;
  /** Hand roll estimate in [-1, 1], used to move specular highlights. */
  tilt: number;
  nails: NailPlacement[];
}

export interface NailGeometryOptions {
  length: NailLength;
  shape?: NailShape;
  /** MediaPipe handedness label ("Left" / "Right"). */
  handedness?: string;
  /** MediaPipe handedness score (0..1). Low scores make facing "unknown". */
  handednessScore?: number;
}

export const FINGER_JOINTS: Record<Finger, { mcp: number; pip: number; dip: number; tip: number }> = {
  Thumb: { mcp: 2, pip: 2, dip: 3, tip: 4 },
  Index: { mcp: 5, pip: 6, dip: 7, tip: 8 },
  Middle: { mcp: 9, pip: 10, dip: 11, tip: 12 },
  Ring: { mcp: 13, pip: 14, dip: 15, tip: 16 },
  Pinky: { mcp: 17, pip: 18, dip: 19, tip: 20 },
};

const FINGER_ORDER: Finger[] = ["Thumb", "Index", "Middle", "Ring", "Pinky"];

/** Finger width relative to the average MCP knuckle spacing. */
const FINGER_WIDTH_FACTOR: Record<Finger, number> = {
  Thumb: 1.18,
  Index: 0.98,
  Middle: 1.0,
  Ring: 0.93,
  Pinky: 0.8,
};

/**
 * Nail bed placement along the DIP->TIP axis, as fractions of that segment
 * (0 = DIP landmark, 1 = TIP landmark). Calibrated on real photos:
 *  - Flat, straight fingers (distal/middle segment ratio ~0.85): the DIP landmark
 *    sits on the joint crease, the cuticle about 45% of the way to the TIP, and
 *    the nail bed ends slightly past the TIP landmark.
 *  - Curled fingers seen from above (ratio ~0.6): the distal segment is
 *    foreshortened, the DIP landmark lands almost on the cuticle and the TIP
 *    landmark around the middle of the nail.
 * We interpolate between the two using the projected distal/middle ratio.
 */
const CUTICLE_FLAT = 0.45;
const CUTICLE_CURLED = 0.12;
const BED_END_FLAT = 1.1;
const BED_END_CURLED = 1.08;
const RATIO_CURLED = 0.6;
const RATIO_FLAT = 0.85;
const THUMB_CUTICLE = 0.3;
const THUMB_BED_END = 1.08;

/** Nail width as a fraction of finger width (knuckle-spacing estimate). */
const NAIL_TO_FINGER = 0.74;
/** Nail width as a fraction of the DIP->TIP segment, and its clamp range. */
const WIDTH_PER_SEGMENT = 0.62;
const WIDTH_MIN_PER_SEGMENT = 0.48;
const WIDTH_MAX_PER_SEGMENT: Record<Finger, number> = {
  Thumb: 0.85,
  Index: 0.74,
  Middle: 0.74,
  Ring: 0.74,
  Pinky: 0.78,
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Where the nail bed starts/ends along DIP->TIP (fractions), from the finger's projected curl. */
export function nailBedSpan(finger: Finger, distalLen: number, middleLen: number): { start: number; end: number } {
  if (finger === "Thumb") return { start: THUMB_CUTICLE, end: THUMB_BED_END };
  const ratio = middleLen > 0 ? distalLen / middleLen : RATIO_FLAT;
  const t = Math.min(1, Math.max(0, (ratio - RATIO_CURLED) / (RATIO_FLAT - RATIO_CURLED)));
  return { start: lerp(CUTICLE_CURLED, CUTICLE_FLAT, t), end: lerp(BED_END_CURLED, BED_END_FLAT, t) };
}

/** Extension past the fingertip, as a fraction of nail bed length. */
export const LENGTH_EXTENSION: Record<NailLength, number> = {
  short: 0.15,
  medium: 0.45,
  long: 0.8,
};

const SHAPE_EXTENSION_SCALE: Partial<Record<NailShape, number>> = {
  stiletto: 1.15,
  coffin: 1.1,
  ballerina: 1.1,
  almond: 1.05,
};

/** Pointed / tapered shapes need some free edge to read as that shape. */
const SHAPE_MIN_EXTENSION: Partial<Record<NailShape, number>> = {
  stiletto: 0.4,
  almond: 0.25,
  coffin: 0.3,
  ballerina: 0.3,
  lipstick: 0.2,
  flare: 0.25,
};

export function extensionRatio(length: NailLength, shape?: NailShape): number {
  const base = LENGTH_EXTENSION[length] ?? LENGTH_EXTENSION.medium;
  if (!shape) return base;
  const scaled = base * (SHAPE_EXTENSION_SCALE[shape] ?? 1);
  return Math.max(scaled, SHAPE_MIN_EXTENSION[shape] ?? 0);
}

const toPx = (l: LandmarkLike, size: ImageSize): Vec2 => ({ x: l.x * size.width, y: l.y * size.height });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: Vec2) => Math.hypot(v.x, v.y);
const dist = (a: Vec2, b: Vec2) => len(sub(a, b));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function isValidLandmarks(landmarks: ArrayLike<LandmarkLike> | null | undefined): boolean {
  if (!landmarks || landmarks.length < 21) return false;
  for (let i = 0; i < 21; i++) {
    const l = landmarks[i];
    if (!l || !Number.isFinite(l.x) || !Number.isFinite(l.y)) return false;
  }
  return true;
}

/**
 * Decide whether the back of the hand or the palm faces the camera.
 *
 * Uses the sign of cross(f, k) in image space (y down), where k runs from the index
 * MCP to the pinky MCP and f is the mean direction of the four proximal phalanges
 * (MCP -> PIP). The proximal phalanges are used instead of wrist -> knuckles
 * because the wrist landmark is often misplaced on close-up nail photos.
 *
 * Calibrated on real, un-mirrored photos (the detector always sees the raw camera
 * frame; front-camera mirroring is display-only): with this version of the hand
 * landmarker the label matches the person's real hand, and a "Right" hand shows its
 * back when the cross product is positive. Mirroring an image flips both the label
 * and the sign, so the rule is mirror-safe.
 */
export function detectHandFacing(
  landmarks: ArrayLike<LandmarkLike>,
  size: ImageSize,
  handedness?: string,
  handednessScore?: number,
): HandFacing {
  if (!isValidLandmarks(landmarks)) return "unknown";
  const label = (handedness ?? "").toLowerCase();
  if (label !== "left" && label !== "right") return "unknown";
  if (handednessScore !== undefined && handednessScore < 0.5) return "unknown";
  const k = sub(toPx(landmarks[17], size), toPx(landmarks[5], size));
  const f = { x: 0, y: 0 };
  for (const mcp of [5, 9, 13, 17]) {
    const d = sub(toPx(landmarks[mcp + 1], size), toPx(landmarks[mcp], size));
    const l = len(d);
    if (l > 0) {
      f.x += d.x / l;
      f.y += d.y / l;
    }
  }
  const norm = len(f) * len(k);
  if (norm === 0) return "unknown";
  const sin = (f.x * k.y - f.y * k.x) / norm;
  // Hand seen edge-on: can't tell.
  if (Math.abs(sin) < 0.12) return "unknown";
  const backSign = label === "right" ? 1 : -1;
  return Math.sign(sin) === backSign ? "back" : "palm";
}

/** Rough hand roll in [-1, 1] from relative knuckle depth plus in-plane rotation. */
export function estimateHandTilt(landmarks: ArrayLike<LandmarkLike>, size: ImageSize): number {
  if (!isValidLandmarks(landmarks)) return 0;
  const i = landmarks[5];
  const p = landmarks[17];
  const knuckleSpan = Math.hypot((i.x - p.x) * size.width, (i.y - p.y) * size.height) || 1;
  // MediaPipe z is roughly in the same scale as normalized x.
  const dz = ((i.z ?? 0) - (p.z ?? 0)) * size.width;
  const depthTilt = clamp(dz / knuckleSpan, -1, 1);
  const w = toPx(landmarks[0], size);
  const m = toPx(landmarks[9], size);
  const roll = Math.atan2(m.x - w.x, w.y - m.y); // 0 when fingers point up
  return clamp(0.6 * depthTilt + 0.4 * Math.sin(roll), -1, 1);
}

function knuckleSpacing(pts: Vec2[]): number {
  const spans = [dist(pts[5], pts[9]), dist(pts[9], pts[13]), dist(pts[13], pts[17])];
  return spans.reduce((s, v) => s + v, 0) / spans.length;
}

/**
 * On close-up photos the thumb is sometimes hallucinated on top of another finger.
 * Drop the thumb nail when it sits on top of another nail.
 */
function dropOverlappingThumb(nails: NailPlacement[]): NailPlacement[] {
  const thumb = nails.find((n) => n.finger === "Thumb");
  if (!thumb) return nails;
  const overlaps = nails.some(
    (n) => n !== thumb && dist(n.center, thumb.center) < 0.9 * Math.max(n.width, thumb.width),
  );
  return overlaps ? nails.filter((n) => n !== thumb) : nails;
}

/** Nail placement for every finger of one hand. */
export function computeNailPlacements(
  landmarks: ArrayLike<LandmarkLike>,
  size: ImageSize,
  options: NailGeometryOptions,
): HandNails {
  if (!isValidLandmarks(landmarks) || !(size.width > 0) || !(size.height > 0)) {
    return { facing: "unknown", backOfHand: false, tilt: 0, nails: [] };
  }
  const pts: Vec2[] = [];
  for (let i = 0; i < 21; i++) pts.push(toPx(landmarks[i], size));

  const facing = detectHandFacing(landmarks, size, options.handedness, options.handednessScore);
  const tilt = estimateHandTilt(landmarks, size);
  const ext = extensionRatio(options.length, options.shape);
  const spacing = knuckleSpacing(pts);

  const nails: NailPlacement[] = [];
  for (const finger of FINGER_ORDER) {
    const j = FINGER_JOINTS[finger];
    const dip = pts[j.dip];
    const tip = pts[j.tip];
    const seg = sub(tip, dip);
    const segLen = len(seg);
    if (segLen < 1e-3) continue;
    const u = { x: seg.x / segLen, y: seg.y / segLen };
    const angle = Math.atan2(u.y, u.x);

    const middleLen = dist(pts[j.pip], dip);
    const span = nailBedSpan(finger, segLen, middleLen);
    const baseLength = segLen * (span.end - span.start);

    // Width: average a knuckle-spacing estimate with a segment-length estimate,
    // then clamp to a plausible range for this segment. Knuckle landmarks are
    // unreliable on curled hands, the segment is foreshortened when the finger
    // points at the camera; the blend + clamp keeps either from going wild.
    const segBased = segLen * (finger === "Thumb" ? 0.66 : WIDTH_PER_SEGMENT);
    const spacingBased = spacing > 0 ? spacing * FINGER_WIDTH_FACTOR[finger] * NAIL_TO_FINGER : segBased;
    const width = Math.max(
      1,
      clamp(0.5 * spacingBased + 0.5 * segBased, segLen * WIDTH_MIN_PER_SEGMENT, segLen * WIDTH_MAX_PER_SEGMENT[finger]),
    );

    const total = baseLength * (1 + ext);
    const cuticle = { x: dip.x + u.x * segLen * span.start, y: dip.y + u.y * segLen * span.start };
    const freeEdge = { x: cuticle.x + u.x * total, y: cuticle.y + u.y * total };
    const center = { x: (cuticle.x + freeEdge.x) / 2, y: (cuticle.y + freeEdge.y) / 2 };

    nails.push({ finger, center, cuticle, freeEdge, angle, width, length: total, baseLength });
  }

  return { facing, backOfHand: facing !== "palm", tilt, nails: dropOverlappingThumb(nails) };
}
