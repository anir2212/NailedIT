/**
 * Single entry point that resolves a per-finger design atlas from *either*
 * input described in docs/AR_DESIGN_TRANSFER.md's "input-format gap, and a
 * concrete way to close it" section:
 *
 *  - Branch A -- the design image contains a detectable hand already
 *    wearing the design (today's behaviour, unchanged): segment every
 *    finger of the first detected hand (segment.ts's `segmentNail`, seeded
 *    the same way `CurvedNailLab.tsx` already seeds it) and build the
 *    atlas from the real regions. Highest fidelity, because the mask is
 *    the actual painted nail.
 *  - Branch B -- no hand is detected: synthesise a `NailRegion` per finger
 *    from the user's chosen `NailShape` (syntheticRegion.ts) instead of
 *    detecting one, honouring `NailArt.perFinger` when present and falling
 *    back to `NailArt.image` for every finger that has no override.
 *
 * Branch selection is exactly the policy the doc proposes: attempt A, fall
 * back to B when no hand is detected. The result always says which branch
 * ran (`branch`), so a caller can never silently serve the lower-fidelity
 * result without knowing it did.
 *
 * `buildDesignAtlas`, `extractSwatch`, the curvature modules and
 * `renderer2d` are all called exactly as they already exist -- this file
 * does not change any of them. It is glue, not maths: Branch A calls into
 * OpenCV (segment.ts) and Branch B loads per-finger images, so (like
 * `buildDesignAtlas`/`paintCurvedHand`) it is not unit tested directly --
 * this project's jsdom test environment has no `ImageData` constructor or
 * working canvas 2D context. The one new piece of pure, testable geometry
 * this depends on is syntheticRegion.ts's `synthesizeNailRegion`.
 */
import { computeNailPlacements } from "@/features/vision/nailGeometry";
import type { DetectedHand } from "@/features/vision/handLandmarker";
import { FINGERS, type Finger, type NailArt, type NailShape } from "@/types/nails";
import { buildDesignAtlas, type DesignAtlas } from "./atlas";
import type { CV } from "./opencv";
import { segmentNail, type NailRegion } from "./segment";
import { synthesizeNailRegion } from "./syntheticRegion";

export type DesignAtlasBranch = "detected-hand" | "synthetic-shape";

export interface ResolvedDesignAtlas {
  atlas: DesignAtlas;
  /** Which branch produced `atlas` -- see module doc comment. */
  branch: DesignAtlasBranch;
  /** Fingers the atlas actually covers (<=5; see atlas.ts's coverage caveat). */
  coverage: Finger[];
}

/**
 * Branch A: a `NailRegion` per finger of one detected hand, by segmenting
 * the real nail. Lifted unchanged from `CurvedNailLab.tsx`'s prior
 * `regionsFromHand` helper so the behaviour this doc calls "today's
 * behaviour" is literally the same code, now shared instead of duplicated.
 */
export function regionsFromDetectedHand(cv: CV, mat: CV, img: ImageData, hand: DetectedHand): Partial<Record<Finger, NailRegion>> {
  const placed = computeNailPlacements(hand.landmarks, { width: img.width, height: img.height }, {
    length: "short",
    handedness: hand.handedness,
    handednessScore: hand.score,
  });
  const out: Partial<Record<Finger, NailRegion>> = {};
  for (const nail of placed.nails) {
    const dir = { x: Math.cos(nail.angle), y: Math.sin(nail.angle) };
    const prior = {
      cuticle: { x: nail.cuticle.x - dir.x * nail.baseLength * 0.05, y: nail.cuticle.y - dir.y * nail.baseLength * 0.05 },
      tip: { x: nail.cuticle.x + dir.x * nail.baseLength * 1.3, y: nail.cuticle.y + dir.y * nail.baseLength * 1.3 },
      width: nail.width,
    };
    out[nail.finger] = segmentNail(cv, mat, prior);
  }
  return out;
}

/** The art URL this finger uses: its own `perFinger` override, else the shared `image`. */
export const artUrlForFinger = (art: NailArt, finger: Finger): string | undefined => art.perFinger?.[finger] || art.image;

/**
 * Resolves a design atlas for a design upload that may or may not contain
 * a detectable hand.
 *
 * `hands` must already be the result of running hand detection on `img`
 * (this function does not itself call into MediaPipe, to keep it testable
 * against a fake `hands` array without a real detector). When `hands` is
 * non-empty, Branch A runs on `img`/`mat` directly. When it is empty,
 * Branch B runs instead: for every finger, `loadFingerImage` resolves
 * `artUrlForFinger(art, finger)` to that URL's own `ImageData` (so a
 * `perFinger` override that points at a differently-sized image is handled
 * correctly) -- the same URL is only loaded once even if several fingers
 * share it. A finger with no resolvable image or a degenerate synthesised
 * region is simply absent from the result, the same way `buildDesignAtlas`
 * already omits a finger whose region didn't segment cleanly.
 */
export async function resolveDesignAtlas(
  cv: CV,
  mat: CV,
  img: ImageData,
  hands: DetectedHand[],
  art: NailArt,
  shape: NailShape,
  loadFingerImage: (url: string) => Promise<ImageData>,
): Promise<ResolvedDesignAtlas> {
  if (hands.length > 0) {
    const regions = regionsFromDetectedHand(cv, mat, img, hands[0]);
    const atlas = buildDesignAtlas(img, regions);
    return { atlas, branch: "detected-hand", coverage: FINGERS.filter((f) => atlas[f]) };
  }

  const loaded = new Map<string, Promise<ImageData>>();
  const loadOnce = (url: string) => {
    let p = loaded.get(url);
    if (!p) {
      p = loadFingerImage(url);
      loaded.set(url, p);
    }
    return p;
  };

  let atlas: DesignAtlas = {};
  for (const finger of FINGERS) {
    const url = artUrlForFinger(art, finger);
    if (!url) continue;
    let fingerImg: ImageData;
    try {
      fingerImg = await loadOnce(url);
    } catch {
      continue;
    }
    const region = synthesizeNailRegion(shape, fingerImg.width, fingerImg.height);
    if (!region) continue;
    atlas = { ...atlas, ...buildDesignAtlas(fingerImg, { [finger]: region }) };
  }
  return { atlas, branch: "synthetic-shape", coverage: FINGERS.filter((f) => atlas[f]) };
}
