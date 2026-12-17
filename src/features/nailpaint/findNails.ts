/**
 * Photo -> one fitted nail per finger. Masks come from the local lab model
 * server (experiments/nail_masks/live_yolo_server.py); finger names and
 * directions come from MediaPipe in the browser when it can see the hand.
 */
import { getHandLandmarker, toDetectedHands, type DetectedHand } from "@/features/vision/handLandmarker";
import { computeNailPlacements, FINGER_JOINTS } from "@/features/vision/nailGeometry";
import { loadImage } from "@/lib/image";
import type { Finger } from "@/types/nails";
import { dot, norm, perp, sub, type Vec } from "./geometry";
import { fitNail, straighten, toPhoto, turnAround, type NailFit, type NailMask } from "./nailSurface";
import { guessFingers, matchFingers, nameFingers, usableDesigns } from "./nailTryOn";

/**
 * Where the nail model runs. Locally, vite.config.ts passes "/nail-finder" on to the model server
 * on this computer; the hosted site sets VITE_NAIL_FINDER_URL to the Modal deployment.
 */
const SERVER = (import.meta.env.VITE_NAIL_FINDER_URL as string | undefined)?.replace(/\/$/, "") || "/nail-finder";

export interface FoundNail {
  mask: NailMask;
  fit: NailFit;
  /** Null when no detected hand explains this nail. */
  finger: Finger | null;
  /** How sure the model is, 0 to 1. */
  score: number;
}

export interface NailPhoto {
  image: ImageData;
  nails: FoundNail[];
}

interface SnapshotReply {
  nails: { box: [number, number, number, number]; score: number }[];
  mask: string;
  error?: string;
}

const context = (canvas: HTMLCanvasElement) => {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("This browser cannot edit photos.");
  return ctx;
};

/** Scales so small webcam nails still get a smooth outline, and huge photos stay quick. */
export function toWorkingCanvas(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const longest = Math.max(width, height);
  const k = longest < 1920 ? 1920 / longest : Math.min(1, 4096 / longest);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * k);
  canvas.height = Math.round(height * k);
  const ctx = context(canvas);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function findNails(canvas: HTMLCanvasElement): Promise<NailPhoto> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.96));
  if (!blob) throw new Error("That photo could not be read.");
  let reply: SnapshotReply;
  try {
    const response = await fetch(`${SERVER}/snapshot`, { method: "POST", body: blob });
    reply = await response.json();
    if (!response.ok) throw new Error(reply.error ?? `The model server replied ${response.status}.`);
  } catch (e) {
    if (e instanceof TypeError) {
      throw new Error(SERVER.startsWith("http")
        ? "The nail finder could not be reached. It may be waking up, so try again in a minute."
        : "The nail model is offline. Run ./experiments/nail_masks/run_hf_yolo_live.sh and try again.");
    }
    throw e;
  }

  const { width, height } = canvas;
  const image = context(canvas).getImageData(0, 0, width, height);
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = width;
  maskCanvas.height = height;
  const maskCtx = context(maskCanvas);
  maskCtx.drawImage(await loadImage(reply.mask), 0, 0);

  const masks = reply.nails.map(({ box }): NailMask => {
    const x0 = Math.max(0, Math.floor(box[0]) - 2);
    const y0 = Math.max(0, Math.floor(box[1]) - 2);
    const w = Math.max(1, Math.min(width, Math.ceil(box[2]) + 2) - x0);
    const h = Math.max(1, Math.min(height, Math.ceil(box[3]) + 2) - y0);
    const rgba = maskCtx.getImageData(x0, y0, w, h).data;
    return { x0, y0, w, h, data: largestPiece(Float32Array.from({ length: w * h }, (_, i) => rgba[i * 4 + 3] / 255), w, h) };
  });

  // More nails than one hand has: both hands need finding, and made-up ones need weeding out.
  const severalHands = masks.length > 5;
  const plain = severalHands ? masks.map((mask) => fitNail(mask)) : [];
  const seen: Matches[] = [];
  let matched: Matches = masks.map(() => null);
  for await (const hands of handsFromSeveralViews(canvas)) {
    const real = severalHands ? hands.filter((hand) => runsAlong(plain, matchFingers(masks, fingersOf([hand], width, height)))) : hands;
    const attempt = matchFingers(masks, fingersOf(real, width, height));
    if (count(attempt) > count(matched)) matched = attempt;
    if (count(matched) >= (severalHands ? masks.length : Math.min(4, masks.length))) break;
    if (severalHands) seen.push(...real.map((hand) => matchFingers(masks, fingersOf([hand], width, height))));
  }
  // A hand seen only in another view tells where its fingers point, but is too unsure to name them.
  const pointing = secondHand(matched, seen);

  const rough = masks.map((mask, i) => {
    const fit = fitNail(mask, matched[i] ?? pointing[i]);
    return fit && !matched[i] ? { ...fit, roll: 0 } : fit;
  });
  const hinted = (i: number) => matched[i] ?? pointing[i];
  const lost = rough.flatMap((fit, i) => (fit && !hinted(i) ? [i] : []));
  const known = rough.flatMap((fit, i) =>
    fit && hinted(i) && hinted(i)!.finger !== "Thumb" ? [{ at: toPhoto(fit, (fit.left + fit.right) / 2, fit.length / 2), u: fit.u }] : [],
  );
  const guesses = guessFingers(image, lost.map((i) => rough[i]!), known);
  const nails = masks.flatMap((mask, i): FoundNail[] => {
    if (!rough[i]) return [];
    const score = reply.nails[i].score;
    if (hinted(i)) return [{ mask, fit: rough[i]!, finger: matched[i]?.finger ?? null, score }];
    const fit = fitNail(mask, guesses[lost.indexOf(i)]);
    // A guessed finger gives the direction only; it says nothing about roll.
    return fit ? [{ mask, fit: { ...fit, roll: 0 }, finger: null, score }] : [];
  });
  return { image, nails: nameMissing(dropImpostors(dropRepeats(nails))) };
}

/** The model sometimes reports one nail twice; keep the surer one. */
export function dropRepeats(nails: FoundNail[]): FoundNail[] {
  const overlap = (a: NailMask, b: NailMask) => {
    const w = Math.min(a.x0 + a.w, b.x0 + b.w) - Math.max(a.x0, b.x0);
    const h = Math.min(a.y0 + a.h, b.y0 + b.h) - Math.max(a.y0, b.y0);
    return w > 0 && h > 0 ? (w * h) / Math.min(a.w * a.h, b.w * b.h) : 0;
  };
  return nails.filter((n, i) => !nails.some((o, j) => overlap(n.mask, o.mask) > 0.75 && (o.score > n.score || (o.score === n.score && j < i))));
}

/**
 * Red cushions and the like can pass for a nail. Once hand tracking has placed
 * a few real ones, anything off the fingers and far bigger than them is not a nail.
 */
export function dropImpostors(nails: FoundNail[]): FoundNail[] {
  const known = nails.filter((n) => n.finger).map((n) => n.fit.length * (n.fit.right - n.fit.left));
  if (known.length < 3) return nails;
  const limit = Math.max(...known) * 2.5;
  return nails.filter((n) => n.finger || n.fit.length * (n.fit.right - n.fit.left) <= limit);
}

/** Fills in finger names from the layout when hand tracking missed some. */
function nameMissing(nails: FoundNail[]): FoundNail[] {
  if (nails.every((n) => n.finger)) return nails;
  const names = nameFingers(nails.map((n) => n.fit));
  return names ? nails.map((n, i) => ({ ...n, finger: names[i] })) : nails;
}

/** Reads every design nail from its other end. */
export const turnDesign = (photo: NailPhoto): NailPhoto => ({
  ...photo,
  nails: photo.nails.map((n) => ({ ...n, fit: turnAround(n.fit) })),
});

/** Keeps the nails of a design photo that are worth copying from. */
export function designNails(photo: NailPhoto): NailPhoto {
  const keep = usableDesigns(photo.image, photo.nails);
  // A doubtful find is fine on a hand, but a poor thing to copy a design from.
  const best = Math.max(...photo.nails.map((n) => n.score));
  return { ...photo, nails: photo.nails.filter((n, i) => keep[i] && n.score > best * 0.6).map((n) => ({ ...n, fit: straighten(n.mask, n.fit) })) };
}

interface HandFinger {
  finger: Finger;
  center: Vec;
  joint: Vec;
  tip: Vec;
}

type Matches = (HandFinger | null)[];
const count = (list: readonly unknown[]) => list.filter(Boolean).length;

/** False when a detected hand lies across the nails it claims: fingers run along long nails. */
export function runsAlong(fits: (NailFit | null)[], hand: ({ joint: Vec; tip: Vec } | null)[]): boolean {
  let [along, across] = [0, 0];
  hand.forEach((finger, i) => {
    const fit = fits[i];
    if (!finger || !fit) return;
    const [long, wide] = [fit.length, fit.right - fit.left];
    if (Math.max(long, wide) < 1.3 * Math.min(long, wide)) return;
    const turn = Math.abs(dot(norm(sub(finger.tip, finger.joint)), long > wide ? fit.u : perp(fit.u)));
    if (turn > 0.8) along++;
    else across++;
  });
  return across <= along / 2;
}

/** The hand that explains most of the nails the first one left over: at least three, and hardly any of its own. */
export function secondHand<T>(matched: (T | null)[], hands: (T | null)[][]): (T | null)[] {
  let best: (T | null)[] = matched.map(() => null);
  for (const hand of hands) {
    const left = hand.map((finger, i) => (matched[i] ? null : finger));
    if (count(left) >= 3 && count(left) >= 2 * (count(hand) - count(left)) && count(left) > count(best)) best = left;
  }
  return best;
}

const fingersOf = (hands: DetectedHand[], width: number, height: number): HandFinger[] =>
  hands.flatMap((hand) =>
    computeNailPlacements(hand.landmarks, { width, height }, { length: "short" }).nails.map((nail) => {
      const at = (i: number) => ({ x: hand.landmarks[i].x * width, y: hand.landmarks[i].y * height });
      const joints = FINGER_JOINTS[nail.finger];
      return { finger: nail.finger, center: nail.center, joint: at(joints.dip), tip: at(joints.tip) };
    }),
  );

/**
 * The hand detector looks for a whole, upright hand and misses many close-ups.
 * Adding space around the photo and turning it recovers a good share of them.
 * Landmarks are mapped back to the original photo.
 */
async function* handsFromSeveralViews(photo: HTMLCanvasElement): AsyncGenerator<DetectedHand[]> {
  const landmarker = await getHandLandmarker("IMAGE").catch(() => null);
  if (!landmarker) return;
  const { width, height } = photo;
  for (const space of [1, 1.6, 2.4])
    for (const turn of [0, 2, 1, 3]) {
      const side = Math.max(width, height) * space;
      const size = 1024;
      const k = size / side;
      const view = document.createElement("canvas");
      view.width = view.height = size;
      const ctx = context(view);
      ctx.fillStyle = "#888";
      ctx.fillRect(0, 0, size, size);
      ctx.translate(size / 2, size / 2);
      ctx.rotate((turn * Math.PI) / 2);
      ctx.scale(k, k);
      ctx.drawImage(photo, -width / 2, -height / 2);
      const back = -(turn * Math.PI) / 2;
      yield toDetectedHands(landmarker.detect(view)).map((hand) => ({
        ...hand,
        landmarks: hand.landmarks.map((l) => {
          const x = (l.x * size - size / 2) / k;
          const y = (l.y * size - size / 2) / k;
          return {
            ...l,
            x: (x * Math.cos(back) - y * Math.sin(back) + width / 2) / width,
            y: (x * Math.sin(back) + y * Math.cos(back) + height / 2) / height,
          };
        }),
      }));
    }
}

/** Drops slivers of a neighbouring nail that fall inside this nail's box. */
export function largestPiece(data: Float32Array, w: number, h: number): Float32Array {
  const label = new Int32Array(w * h);
  let best = 0;
  let bestSize = 0;
  let next = 0;
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (label[start] || data[start] < 0.02) continue;
    label[start] = ++next;
    stack.push(start);
    let size = 0;
    while (stack.length) {
      const k = stack.pop()!;
      size++;
      const x = k % w;
      for (const n of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]) {
        if (n < 0 || n >= w * h || label[n] || data[n] < 0.02) continue;
        label[n] = next;
        stack.push(n);
      }
    }
    if (size > bestSize) {
      bestSize = size;
      best = next;
    }
  }
  return data.map((v, k) => (label[k] === best ? v : 0));
}

/**
 * Picks a design nail for each wearer nail: same finger where known, otherwise
 * the next unused design, so accent nails still show up.
 */
export function assignDesigns(wearer: Pick<FoundNail, "finger">[], designs: Pick<FoundNail, "finger">[]): number[] {
  if (designs.length === 0) return wearer.map(() => -1);
  const chosen = wearer.map((n) => (n.finger ? designs.findIndex((d) => d.finger === n.finger) : -1));
  const unused = designs.map((_, i) => i).filter((i) => !chosen.includes(i));
  let turn = 0;
  return chosen.map((c) => (c >= 0 ? c : unused.shift() ?? turn++ % designs.length));
}
