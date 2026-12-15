/**
 * Temporal smoothing for live try-on: tracks hands across frames (nearest wrist),
 * smooths each nail's centre / angle / size with One Euro filters, and debounces
 * the back-of-hand flag so nails don't flicker on and off.
 */
import type { Finger } from "@/types/nails";
import { AngleOneEuroFilter, OneEuroFilter, OneEuroFilter2D } from "./oneEuroFilter";
import type { HandNails, NailPlacement, Vec2 } from "./nailGeometry";

interface NailFilters {
  center: OneEuroFilter2D;
  angle: AngleOneEuroFilter;
  width: OneEuroFilter;
  length: OneEuroFilter;
  baseLength: OneEuroFilter;
}

interface Track {
  id: number;
  wrist: Vec2;
  lastSeen: number;
  nails: Map<Finger, NailFilters>;
  tilt: OneEuroFilter;
  back: boolean;
  flipVotes: number;
}

export interface SmoothedHand extends HandNails {
  id: number;
}

export interface HandSmootherOptions {
  /** Forget a hand not seen for this long (seconds). */
  maxGap?: number;
  /** Max wrist jump (pixels) to still count as the same hand. */
  matchDistance?: number;
  /** Consecutive frames needed to flip back/palm state. */
  flipFrames?: number;
}

const newNailFilters = (): NailFilters => ({
  center: new OneEuroFilter2D({ minCutoff: 1.2, beta: 0.015, dCutoff: 1 }),
  angle: new AngleOneEuroFilter({ minCutoff: 1.2, beta: 0.4, dCutoff: 1 }),
  width: new OneEuroFilter({ minCutoff: 0.6, beta: 0.003, dCutoff: 1 }),
  length: new OneEuroFilter({ minCutoff: 0.8, beta: 0.003, dCutoff: 1 }),
  baseLength: new OneEuroFilter({ minCutoff: 0.8, beta: 0.003, dCutoff: 1 }),
});

export class HandSmoother {
  private tracks: Track[] = [];
  private nextId = 1;
  private maxGap: number;
  private matchDistance: number;
  private flipFrames: number;

  constructor({ maxGap = 0.4, matchDistance = 200, flipFrames = 3 }: HandSmootherOptions = {}) {
    this.maxGap = maxGap;
    this.matchDistance = matchDistance;
    this.flipFrames = flipFrames;
  }

  /**
   * @param hands raw per-hand geometry
   * @param wrists wrist position (pixels) for each entry of `hands`
   * @param t timestamp in seconds
   */
  update(hands: HandNails[], wrists: Vec2[], t: number): SmoothedHand[] {
    this.tracks = this.tracks.filter((tr) => t - tr.lastSeen <= this.maxGap);
    const used = new Set<Track>();
    const out: SmoothedHand[] = [];

    hands.forEach((hand, i) => {
      const wrist = wrists[i] ?? { x: 0, y: 0 };
      let best: Track | null = null;
      let bestD = this.matchDistance;
      for (const tr of this.tracks) {
        if (used.has(tr)) continue;
        const d = Math.hypot(tr.wrist.x - wrist.x, tr.wrist.y - wrist.y);
        if (d < bestD) {
          bestD = d;
          best = tr;
        }
      }
      if (!best) {
        best = {
          id: this.nextId++,
          wrist,
          lastSeen: t,
          nails: new Map(),
          tilt: new OneEuroFilter({ minCutoff: 1, beta: 0.5 }),
          back: hand.backOfHand,
          flipVotes: 0,
        };
        this.tracks.push(best);
      }
      used.add(best);
      best.wrist = wrist;
      best.lastSeen = t;

      if (hand.backOfHand !== best.back) {
        best.flipVotes++;
        if (best.flipVotes >= this.flipFrames) {
          best.back = hand.backOfHand;
          best.flipVotes = 0;
        }
      } else {
        best.flipVotes = 0;
      }

      const nails: NailPlacement[] = hand.nails.map((n) => {
        let f = best!.nails.get(n.finger);
        if (!f) {
          f = newNailFilters();
          best!.nails.set(n.finger, f);
        }
        const center = f.center.filter(n.center, t);
        const angle = f.angle.filter(n.angle, t);
        const width = f.width.filter(n.width, t);
        const length = f.length.filter(n.length, t);
        const baseLength = f.baseLength.filter(n.baseLength, t);
        const ux = Math.cos(angle);
        const uy = Math.sin(angle);
        const cuticle = { x: center.x - (ux * length) / 2, y: center.y - (uy * length) / 2 };
        const freeEdge = { x: center.x + (ux * length) / 2, y: center.y + (uy * length) / 2 };
        return { finger: n.finger, center, angle, width, length, baseLength, cuticle, freeEdge };
      });

      out.push({
        id: best.id,
        facing: hand.facing,
        backOfHand: best.back,
        tilt: best.tilt.filter(hand.tilt, t),
        nails,
      });
    });
    return out;
  }

  reset(): void {
    this.tracks = [];
  }
}
