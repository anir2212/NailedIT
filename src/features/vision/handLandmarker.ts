/**
 * Lazy singleton loader for MediaPipe HandLandmarker. The library (~MBs of wasm)
 * is only fetched when a try-on component first asks for it. Everything runs on
 * device: frames are never sent anywhere.
 */
import type { HandLandmarker, HandLandmarkerResult } from "@mediapipe/tasks-vision";

export type { HandLandmarker, HandLandmarkerResult };
export type DetectionMode = "IMAGE" | "VIDEO";

export const MEDIAPIPE_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
export const HAND_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

export class HandLandmarkerLoadError extends Error {
  readonly cause: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "HandLandmarkerLoadError";
    this.cause = cause;
  }
}

type VisionModule = typeof import("@mediapipe/tasks-vision");

let visionPromise: Promise<VisionModule> | null = null;
let filesetPromise: Promise<Awaited<ReturnType<VisionModule["FilesetResolver"]["forVisionTasks"]>>> | null = null;
const instances: Partial<Record<DetectionMode, Promise<HandLandmarker>>> = {};

async function create(mode: DetectionMode): Promise<HandLandmarker> {
  if (typeof window === "undefined" || typeof WebAssembly === "undefined") {
    throw new HandLandmarkerLoadError("This browser does not support WebAssembly, which hand tracking needs.");
  }
  let vision: VisionModule;
  try {
    visionPromise ??= import("@mediapipe/tasks-vision");
    vision = await visionPromise;
  } catch (e) {
    visionPromise = null;
    throw new HandLandmarkerLoadError("Could not load the hand-tracking library. Check your connection and try again.", e);
  }
  let fileset;
  try {
    filesetPromise ??= vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
    fileset = await filesetPromise;
  } catch (e) {
    filesetPromise = null;
    throw new HandLandmarkerLoadError("Could not download the hand-tracking engine. Check your connection and try again.", e);
  }
  const make = (delegate: "GPU" | "CPU") =>
    vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
      runningMode: mode,
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  try {
    return await make("GPU");
  } catch (gpuError) {
    try {
      return await make("CPU");
    } catch (cpuError) {
      throw new HandLandmarkerLoadError("Could not start hand tracking on this device.", { gpuError, cpuError });
    }
  }
}

/** Get (creating on first call) the shared HandLandmarker for a running mode. */
export function getHandLandmarker(mode: DetectionMode): Promise<HandLandmarker> {
  let p = instances[mode];
  if (!p) {
    p = create(mode);
    instances[mode] = p;
    // Allow retry after a failure.
    p.catch(() => {
      if (instances[mode] === p) delete instances[mode];
    });
  }
  return p;
}

/** Free a landmarker's resources (optional; e.g. when leaving the try-on page). */
export async function closeHandLandmarker(mode: DetectionMode): Promise<void> {
  const p = instances[mode];
  if (!p) return;
  delete instances[mode];
  try {
    (await p).close();
  } catch {
    /* already failed or closed */
  }
}

export interface DetectedHand {
  landmarks: { x: number; y: number; z: number }[];
  handedness: string;
  score: number;
}

/** Flatten a MediaPipe result into a friendlier per-hand array. */
export function toDetectedHands(result: HandLandmarkerResult | null | undefined): DetectedHand[] {
  if (!result?.landmarks) return [];
  return result.landmarks.map((lm, i) => {
    const cat = result.handedness?.[i]?.[0];
    return {
      landmarks: lm.map((l) => ({ x: l.x, y: l.y, z: l.z ?? 0 })),
      handedness: cat?.categoryName ?? "",
      score: cat?.score ?? 0,
    };
  });
}
