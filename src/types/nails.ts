// Shared nail configuration types used by the configurator, sizing, try-on and orders.

export const NAIL_SHAPES = [
  "oval",
  "round",
  "square",
  "squoval",
  "almond",
  "stiletto",
  "coffin",
  "ballerina",
  "lipstick",
  "flare",
] as const;
export type NailShape = (typeof NAIL_SHAPES)[number];

export const NAIL_LENGTHS = ["short", "medium", "long"] as const;
export type NailLength = (typeof NAIL_LENGTHS)[number];

export const NAIL_FINISHES = ["glossy", "matte", "chrome", "cat-eye"] as const;
export type NailFinish = (typeof NAIL_FINISHES)[number];

export const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"] as const;
export type Finger = (typeof FINGERS)[number];

export const HANDS = ["left", "right"] as const;
export type Hand = (typeof HANDS)[number];

/** Press-on size label "0".."11" (0 = widest), or "" when not chosen yet. */
export type NailSize = string;
export const NAIL_SIZES: NailSize[] = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"];

export type HandSizes = Record<Finger, NailSize>;

export interface SpareSize {
  hand: Hand;
  finger: Finger;
  size: NailSize;
}

export interface SizingProfile {
  left: HandSizes;
  right: HandSizes;
  /** Measured nail widths in mm (photo sizer only). */
  widthsMm?: Partial<Record<Hand, Partial<Record<Finger, number>>>>;
  /** Adjacent sizes added for fingers measured close to a size boundary. */
  spares: SpareSize[];
  method: "manual" | "photo";
  updatedAt: string;
}

/**
 * Artwork to render on nails. Images are URLs usable as <img src>
 * (data URLs for user uploads, bundled asset URLs for catalog designs).
 */
export interface NailArt {
  /** One image used for every nail (cropped to the nail by the renderer). */
  image: string;
  /** Optional per-finger crops that override `image` for that finger. */
  perFinger?: Partial<Record<Finger, string>>;
}

export const emptyHandSizes = (): HandSizes => ({ Thumb: "", Index: "", Middle: "", Ring: "", Pinky: "" });
