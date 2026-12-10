/**
 * Parametric curvature approximation for a nail's cross-section.
 *
 * This is NOT 3D reconstruction, depth estimation or a learned model. It is a
 * cheap, honest stand-in for "a real nail is curved across its width, so a
 * flat design foreshortens near the edges" -- modelled as a section of a
 * circular arc (a parabola would do just as well; the arc gives a closed-form
 * inverse).
 *
 * Picture the nail's cross-section as an arc spanning a half-angle `phiMax`
 * (0 = flat, bigger = more curved). A point at *uniform* arc-length position
 * t in [-1, 1] across that cross-section -- i.e. a position in the flat
 * design texture, which is printed/painted as if unrolled from the curved
 * surface -- projects, under an orthographic camera looking straight down the
 * nail, to screen position
 *
 *   x(t) = sin(t * phiMax) / sin(phiMax)
 *
 * sin() flattens out away from 0, so equal steps of t near the edges produce
 * *smaller* steps of x: that's the foreshortening of a surface curving away
 * from the viewer. Rendering needs the inverse -- given a screen column x,
 * which texture column t do we sample:
 *
 *   t(x) = asin(x * sin(phiMax)) / phiMax
 *
 * whose slope dt/dx grows towards the edges: more texture gets packed into
 * the same amount of screen space near the edges than at the centre, which
 * is what reads as curvature.
 */
import { clamp } from "./geometry";

/** Cross-section half-angle (radians) at full curvature strength. Kept short
 * of pi/2 so asin() never nears its singularity. */
export const MAX_CURVATURE_PHI = 1.3;

/**
 * Maps a screen-space column `t` (fraction across the nail's width, in
 * [-0.5, 0.5]) to the texture-space column to sample, for a cross-section
 * curved by `strength` in [0, 1] (0 = flat / identity, 1 = most curved).
 *
 * Always returns a finite value in [-0.5, 0.5]: out-of-range or non-finite
 * inputs are clamped rather than allowed to propagate NaN.
 */
export function curvedColumn(t: number, strength: number): number {
  const safeT = Number.isFinite(t) ? clamp(t, -0.5, 0.5) : 0;
  const k = Number.isFinite(strength) ? clamp(strength, 0, 1) : 0;
  const phiMax = k * MAX_CURVATURE_PHI;
  if (phiMax < 1e-6) return safeT;
  const x = safeT * 2; // -> [-1, 1]
  const sinPhiMax = Math.sin(phiMax);
  const arg = clamp(x * sinPhiMax, -1, 1);
  const tex = Math.asin(arg) / phiMax; // -> [-1, 1]
  return clamp(tex / 2, -0.5, 0.5);
}
