import type { Finger, Hand, HandSizes, SizingProfile, SpareSize } from "@/types/nails";
import { FINGERS, NAIL_SIZES, emptyHandSizes } from "@/types/nails";

/**
 * Nail widths in mm, read from src/assets/sizechart-nails.jpg. The chart lists a width
 * for every size 0..11 (13.5 down to 7 in 0.5 mm steps), so nothing is extrapolated.
 */
export const SIZE_CHART_MM: Record<string, number> = {
  "0": 13.5,
  "1": 12.5,
  "2": 11.5,
  "3": 11,
  "4": 10.5,
  "5": 10,
  "6": 9.5,
  "7": 9,
  "8": 8.5,
  "9": 8,
  "10": 7.5,
  "11": 7,
};

/** A flat photo underestimates the curved nail width, so add this. */
export const CURVATURE_ALLOWANCE_MM = 0.5;
/**
 * Tight-fit threshold. Sizes are 0.5 mm apart, so a symmetric rule would flag
 * almost every finger. Only flag when the chosen nail has this little slack
 * over the needed width; then include the next wider size as a spare.
 */
export const BORDERLINE_MM = 0.15;
const EPS = 1e-9;

export interface SizeResult {
  size: string;
  borderline: boolean;
  /** Adjacent size to also order when borderline. */
  spare?: string;
  /** Needed width exceeds size 0, or is more than 0.5 mm narrower than size 11. */
  outOfRange: boolean;
}

export function widthToSize(mm: number): SizeResult {
  const need = mm + CURVATURE_ALLOWANCE_MM;
  const w = (i: number) => SIZE_CHART_MM[NAIL_SIZES[i]];
  const last = NAIL_SIZES.length - 1;

  if (need > w(0) + EPS) return { size: NAIL_SIZES[0], borderline: false, outOfRange: true };
  // Smallest nail (highest index) whose width still covers the needed width.
  let idx = 0;
  for (let i = 0; i <= last; i++) if (w(i) + EPS >= need) idx = i;
  const outOfRange = need < w(last) - 0.5 - EPS;

  const slack = w(idx) - need; // room before a wider nail would be needed
  let borderline = false;
  let spare: string | undefined;
  if (idx > 0 && slack <= BORDERLINE_MM + EPS) {
    borderline = true;
    spare = NAIL_SIZES[idx - 1];
  }
  return { size: NAIL_SIZES[idx], borderline, ...(spare ? { spare } : {}), outOfRange };
}

export type HandWidths = Record<Finger, number>;

export interface BuildProfileResult {
  profile: SizingProfile;
  notes: string[];
}

const otherHand = (h: Hand): Hand => (h === "left" ? "right" : "left");

/** Build a photo-method SizingProfile. A single measured hand is mirrored to the other. */
export function buildSizingProfile(
  measured: Partial<Record<Hand, HandWidths>>,
  now: Date = new Date(),
): BuildProfileResult {
  const hands = (["left", "right"] as Hand[]).filter((h) => measured[h]);
  if (hands.length === 0) throw new Error("No measured hand supplied");

  const notes: string[] = [];
  const sizes: Record<Hand, HandSizes> = { left: emptyHandSizes(), right: emptyHandSizes() };
  const widthsMm: NonNullable<SizingProfile["widthsMm"]> = {};
  const spares: SpareSize[] = [];

  for (const hand of hands) {
    const widths = measured[hand] as HandWidths;
    widthsMm[hand] = { ...widths };
    for (const finger of FINGERS) {
      const r = widthToSize(widths[finger]);
      sizes[hand][finger] = r.size;
      if (r.borderline && r.spare) spares.push({ hand, finger, size: r.spare });
      if (r.outOfRange) notes.push(`${hand} ${finger} is outside the size chart range; check it manually.`);
    }
  }

  if (hands.length === 1) {
    const from = hands[0];
    const to = otherHand(from);
    sizes[to] = { ...sizes[from] };
    spares.push(...spares.filter((s) => s.hand === from).map((s) => ({ ...s, hand: to })));
    notes.push(`Only your ${from} hand was measured; the ${to} hand uses the same sizes (mirrored).`);
  }

  return {
    profile: { left: sizes.left, right: sizes.right, widthsMm, spares, method: "photo", updatedAt: now.toISOString() },
    notes,
  };
}
