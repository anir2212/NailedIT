/**
 * Canvas 2D nail renderer: shape clip + cover-fit art + finish effects.
 */
import type { Finger, NailArt, NailFinish, NailShape } from "@/types/nails";
import type { NailPlacement } from "./nailGeometry";
import { SHAPE_WIDTH_SCALE, createNailPath } from "./nailShapes";

/* ---------------------------------- images --------------------------------- */

const imageCache = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement>>();

const needsCors = (url: string) => {
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    return new URL(url).origin !== window.location.origin;
  } catch {
    return false;
  }
};

function loadOnce(url: string, cors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load image: ${url.slice(0, 80)}`));
    img.src = url;
  });
}

/**
 * Load (and cache) an image. Cross-origin URLs are first requested with CORS so
 * snapshots stay exportable; if the server refuses, we retry without CORS (the
 * nail still renders, but the canvas becomes tainted for toDataURL).
 */
export function loadImage(url: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(url);
  if (cached) return Promise.resolve(cached);
  const inflight = pending.get(url);
  if (inflight) return inflight;
  const p = (needsCors(url) ? loadOnce(url, true).catch(() => loadOnce(url, false)) : loadOnce(url, false))
    .then((img) => {
      imageCache.set(url, img);
      pending.delete(url);
      return img;
    })
    .catch((e) => {
      pending.delete(url);
      throw e;
    });
  pending.set(url, p);
  return p;
}

/** Returns the image if it is already loaded, otherwise null. */
export function getLoadedImage(url: string | undefined | null): HTMLImageElement | null {
  if (!url) return null;
  return imageCache.get(url) ?? null;
}

/** All image URLs referenced by an art object. */
export function artImageUrls(art: NailArt | null | undefined): string[] {
  if (!art) return [];
  const urls = new Set<string>();
  if (art.image) urls.add(art.image);
  for (const u of Object.values(art.perFinger ?? {})) if (u) urls.add(u);
  return [...urls];
}

/** Preload every image of an art object; resolves when all settled. */
export async function preloadArt(art: NailArt | null | undefined): Promise<void> {
  await Promise.allSettled(artImageUrls(art).map(loadImage));
}

export const artUrlForFinger = (art: NailArt | null | undefined, finger: Finger): string | null =>
  art ? art.perFinger?.[finger] || art.image || null : null;

/**
 * How art is mapped onto a nail:
 *  - "full": the whole image is cover-fitted to the nail (nail-art crops, e.g. from the per-finger cropper).
 *  - "center-crop": only a central window (~36% of the short side) is used, for catalog photos of whole hands.
 */
export type ArtFit = "full" | "center-crop";

/** Fraction of the image's short side used by "center-crop". */
export const CENTER_CROP_FRACTION = 0.36;

const hasPerFinger = (art: NailArt | null | undefined) =>
  !!art?.perFinger && Object.values(art.perFinger).some(Boolean);

/**
 * Fit for one finger. Per-finger images are always cropped by the user, so they use
 * "full". The shared image uses `artFit` if given, else "center-crop" when the art has
 * no per-finger crops (a catalog photo) and "full" otherwise.
 */
export function resolveArtFit(art: NailArt | null | undefined, finger: Finger, artFit?: ArtFit): ArtFit {
  if (art?.perFinger?.[finger]) return "full";
  if (artFit) return artFit;
  return hasPerFinger(art) ? "full" : "center-crop";
}

/** Skin-tone test (Kovac et al. RGB rule). */
const isSkin = (r: number, g: number, b: number) =>
  r > 95 && g > 40 && b > 20 && r > g && r > b && Math.max(r, g, b) - Math.min(r, g, b) > 15 && Math.abs(r - g) > 15;

/**
 * Pick the centre (normalized 0..1) of the crop window for a hand photo: among
 * windows near the image centre, prefer the one with the fewest skin pixels (most
 * likely to land on a nail), with a small bias towards the exact centre.
 * Pure: takes RGBA pixels of a (small) downscaled copy of the image.
 */
export function findArtFocus(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  windowFrac = CENTER_CROP_FRACTION,
): { x: number; y: number } {
  if (!(width > 0) || !(height > 0) || pixels.length < width * height * 4) return { x: 0.5, y: 0.5 };
  // Integral image of "not skin" so each window costs O(1).
  const W = width + 1;
  const integral = new Float64Array(W * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      row += isSkin(pixels[i], pixels[i + 1], pixels[i + 2]) ? 0 : 1;
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const side = Math.max(1, Math.round(Math.min(width, height) * windowFrac * 0.6));
  const sum = (x0: number, y0: number) =>
    integral[(y0 + side) * W + x0 + side] - integral[y0 * W + x0 + side] - integral[(y0 + side) * W + x0] + integral[y0 * W + x0];
  let best = { x: 0.5, y: 0.5 };
  let bestScore = -Infinity;
  const steps = 6;
  // Search window centres within the central 50% of the image.
  for (let sy = 0; sy <= steps; sy++) {
    for (let sx = 0; sx <= steps; sx++) {
      const cx = 0.25 + (0.5 * sx) / steps;
      const cy = 0.25 + (0.5 * sy) / steps;
      const x0 = Math.min(width - side, Math.max(0, Math.round(cx * width - side / 2)));
      const y0 = Math.min(height - side, Math.max(0, Math.round(cy * height - side / 2)));
      const nonSkin = sum(x0, y0) / (side * side);
      const score = nonSkin - 0.35 * Math.hypot(cx - 0.5, cy - 0.5);
      if (score > bestScore) {
        bestScore = score;
        best = { x: (x0 + side / 2) / width, y: (y0 + side / 2) / height };
      }
    }
  }
  return best;
}

const focusCache = new WeakMap<HTMLImageElement, { x: number; y: number }>();

function artFocus(img: HTMLImageElement): { x: number; y: number } {
  const cached = focusCache.get(img);
  if (cached) return cached;
  let focus = { x: 0.5, y: 0.5 };
  try {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const s = 64 / Math.max(iw, ih);
    const w = Math.max(1, Math.round(iw * s));
    const h = Math.max(1, Math.round(ih * s));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(img, 0, 0, w, h);
      focus = findArtFocus(ctx.getImageData(0, 0, w, h).data, w, h);
    }
  } catch {
    // Cross-origin (tainted) images can't be read: use the plain centre.
  }
  focusCache.set(img, focus);
  return focus;
}

/** Source rectangle of `img` to draw into a nail box of aspect `aspect` (= width / height). */
export function artSourceRect(
  iw: number,
  ih: number,
  aspect: number,
  fit: ArtFit,
  focus: { x: number; y: number } = { x: 0.5, y: 0.5 },
): { sx: number; sy: number; sw: number; sh: number } {
  let regionW = iw;
  let regionH = ih;
  if (fit === "center-crop") {
    const side = Math.min(iw, ih) * CENTER_CROP_FRACTION;
    regionW = side;
    regionH = side;
  }
  let sw = regionW;
  let sh = regionH;
  if (sw / sh > aspect) sw = sh * aspect;
  else sh = sw / aspect;
  const cx = fit === "center-crop" ? focus.x * iw : iw / 2;
  const cy = fit === "center-crop" ? focus.y * ih : ih / 2;
  const sx = Math.min(iw - sw, Math.max(0, cx - sw / 2));
  const sy = Math.min(ih - sh, Math.max(0, cy - sh / 2));
  return { sx, sy, sw, sh };
}

/* --------------------------------- drawing --------------------------------- */

export interface DrawNailsOptions {
  art: NailArt | null;
  shape: NailShape;
  finish: NailFinish;
  /** Hand roll in [-1, 1]; moves chrome / cat-eye / gloss highlights. */
  tilt?: number;
  /** Seconds, for subtle animated shimmer (live mode). */
  time?: number;
  /** How the shared art image is mapped; see resolveArtFit for the default. */
  artFit?: ArtFit;
}

const NUDE_TOP = "#f2c4bb";
const NUDE_BOTTOM = "#e3a79c";

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number, fit: ArtFit) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return false;
  const { sx, sy, sw, sh } = artSourceRect(iw, ih, w / h, fit, fit === "center-crop" ? artFocus(img) : undefined);
  // Art is authored with the free edge at the top of the image; our local box has
  // the free edge at the bottom, so rotate 180deg (a rotation, not a mirror).
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(Math.PI);
  ctx.drawImage(img, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
  ctx.restore();
  return true;
}

function drawBase(ctx: CanvasRenderingContext2D, img: HTMLImageElement | null, w: number, h: number, fit: ArtFit) {
  if (img && drawCover(ctx, img, w, h, fit)) return;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, NUDE_TOP);
  g.addColorStop(1, NUDE_BOTTOM);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** Vertical band across the nail width at fractional x `pos`, of fractional width `size`. */
function band(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  pos: number,
  size: number,
  color: (a: number) => string,
  peak: number,
) {
  const g = ctx.createLinearGradient(0, 0, w, 0);
  const s = (v: number) => Math.min(1, Math.max(0, v));
  g.addColorStop(0, color(0));
  g.addColorStop(s(pos - size), color(0));
  g.addColorStop(s(pos), color(peak));
  g.addColorStop(s(pos + size), color(0));
  g.addColorStop(1, color(0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

const white = (a: number) => `rgba(255,255,255,${a})`;

function drawFinish(ctx: CanvasRenderingContext2D, finish: NailFinish, w: number, h: number, tilt: number, time: number) {
  const t = Math.max(-1, Math.min(1, tilt));
  switch (finish) {
    case "glossy": {
      ctx.globalCompositeOperation = "screen";
      band(ctx, w, h, 0.3 + 0.12 * t, 0.14, white, 0.55);
      // Small hot spot near the cuticle.
      const r = ctx.createRadialGradient(w * (0.36 + 0.1 * t), h * 0.22, 0, w * (0.36 + 0.1 * t), h * 0.22, w * 0.3);
      r.addColorStop(0, white(0.45));
      r.addColorStop(1, white(0));
      ctx.fillStyle = r;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case "matte": {
      ctx.globalCompositeOperation = "saturation";
      ctx.fillStyle = "rgba(128,128,128,0.35)";
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "rgba(255,255,255,0.07)";
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case "chrome": {
      const g = ctx.createLinearGradient(0, 0, w, h * 0.35);
      g.addColorStop(0, "rgba(90,90,100,0.9)");
      g.addColorStop(0.3, "rgba(235,238,245,0.9)");
      g.addColorStop(0.5, "rgba(120,124,135,0.9)");
      g.addColorStop(0.75, "rgba(245,246,250,0.9)");
      g.addColorStop(1, "rgba(80,82,92,0.9)");
      ctx.globalCompositeOperation = "overlay";
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "screen";
      band(ctx, w, h, 0.5 + 0.38 * t + 0.04 * Math.sin(time * 1.3), 0.12, white, 0.85);
      break;
    }
    case "cat-eye": {
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = "rgba(40,28,60,0.75)";
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "rgba(15,10,25,0.35)";
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "screen";
      const pos = 0.5 + 0.35 * t + 0.08 * Math.sin(time * 1.7);
      band(ctx, w, h, pos, 0.22, (a) => `rgba(200,170,255,${a})`, 0.35);
      band(ctx, w, h, pos, 0.06, white, 0.85);
      break;
    }
  }
  ctx.globalCompositeOperation = "source-over";
}

/** Draws one nail. Assumes the context transform maps placement pixels to canvas pixels. */
export function drawNail(ctx: CanvasRenderingContext2D, nail: NailPlacement, opts: DrawNailsOptions): void {
  const w = nail.width * (SHAPE_WIDTH_SCALE[opts.shape] ?? 1);
  const h = nail.length;
  if (!(w > 1) || !(h > 1)) return;
  const path = createNailPath(opts.shape, w, h);
  const img = getLoadedImage(artUrlForFinger(opts.art, nail.finger));

  ctx.save();
  ctx.translate(nail.center.x, nail.center.y);
  // Local +y must point along the nail (cuticle -> free edge).
  ctx.rotate(nail.angle - Math.PI / 2);
  ctx.translate(-w / 2, -h / 2);

  // Contact shadow so the nail doesn't look pasted on.
  ctx.save();
  ctx.shadowColor = "rgba(40,20,20,0.35)";
  ctx.shadowBlur = Math.max(2, w * 0.15);
  ctx.shadowOffsetY = Math.max(1, w * 0.04);
  ctx.fillStyle = NUDE_BOTTOM;
  ctx.fill(path);
  ctx.restore();

  ctx.save();
  ctx.clip(path);
  drawBase(ctx, img, w, h, resolveArtFit(opts.art, nail.finger, opts.artFit));
  drawFinish(ctx, opts.finish, w, h, opts.tilt ?? 0, opts.time ?? 0);
  // Cuticle-side shading and an inner edge darkening for curvature.
  const cg = ctx.createLinearGradient(0, 0, 0, h * 0.25);
  cg.addColorStop(0, "rgba(60,25,25,0.22)");
  cg.addColorStop(1, "rgba(60,25,25,0)");
  ctx.fillStyle = cg;
  ctx.fillRect(0, 0, w, h * 0.25);
  const sg = ctx.createLinearGradient(0, 0, w, 0);
  sg.addColorStop(0, "rgba(0,0,0,0.18)");
  sg.addColorStop(0.18, "rgba(0,0,0,0)");
  sg.addColorStop(0.82, "rgba(0,0,0,0)");
  sg.addColorStop(1, "rgba(0,0,0,0.18)");
  ctx.fillStyle = sg;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  ctx.lineWidth = Math.max(0.75, w * 0.025);
  ctx.strokeStyle = "rgba(60,30,30,0.28)";
  ctx.stroke(path);
  ctx.restore();
}

export function drawNails(ctx: CanvasRenderingContext2D, nails: NailPlacement[], opts: DrawNailsOptions): void {
  for (const nail of nails) drawNail(ctx, nail, opts);
}
