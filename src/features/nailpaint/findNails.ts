/**
 * Photo -> one fitted nail per finger. Masks come from the local lab model
 * server (experiments/nail_masks/live_yolo_server.py); finger names and
 * directions come from MediaPipe in the browser when it can see the hand.
 */
import { getHandLandmarker, toDetectedHands, type DetectedHand } from "@/features/vision/handLandmarker";
import { computeNailPlacements, FINGER_JOINTS } from "@/features/vision/nailGeometry";
import { loadImage } from "@/lib/image";
import type { Finger } from "@/types/nails";
import type { Vec } from "./geometry";
import { fitNail, straighten, turnAround, type NailFit, type NailMask } from "./nailSurface";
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

  let matched: ReturnType<typeof matchFingers<HandFinger>> = masks.map(() => null);
  for await (const hands of handsFromSeveralViews(canvas)) {
    const attempt = matchFingers(masks, fingersOf(hands, width, height));
    if (attempt.filter(Boolean).length > matched.filter(Boolean).length) matched = attempt;
    if (matched.filter(Boolean).length >= Math.min(4, masks.length)) break;
  }

  const rough = masks.map((mask, i) => fitNail(mask, matched[i]));
  const lost = rough.flatMap((fit, i) => (fit && !matched[i] ? [i] : []));
  const known = rough.flatMap((fit, i) => (fit && matched[i] && matched[i]!.finger !== "Thumb" ? [fit.u] : []));
  const guesses = guessFingers(image, lost.map((i) => rough[i]!), known);
  const nails = masks.flatMap((mask, i): FoundNail[] => {
    const finger = matched[i];
    if (!rough[i]) return [];
    if (finger) return [{ mask, fit: rough[i]!, finger: finger.finger, score: reply.nails[i].score }];
    const fit = fitNail(mask, guesses[lost.indexOf(i)]);
    // A guessed finger gives the direction only; it says nothing about roll.
    return fit ? [{ mask, fit: { ...fit, roll: 0 }, finger: null, score: reply.nails[i].score }] : [];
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
