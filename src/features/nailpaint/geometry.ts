// Small vector + colour helpers shared by the nail painter. Pure, unit tested.

export interface Vec {
  x: number;
  y: number;
}

export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
export const len = (a: Vec) => Math.hypot(a.x, a.y);
export const norm = (a: Vec): Vec => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};
/** Perpendicular (rotated +90° in image space). */
export const perp = (u: Vec): Vec => ({ x: -u.y, y: u.x });

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** sRGB (0–255) to CIE Lab (D65). */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const R = lin(r);
  const G = lin(g);
  const B = lin(b);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X);
  const fy = f(Y);
  const fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIELAB (D65) to sRGB, 0 to 255. */
export function labToRgb(l: number, a: number, b: number): [number, number, number] {
  const fy = (l + 16) / 116;
  const back = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const x = back(fy + a / 500) * 0.95047;
  const y = back(fy);
  const z = back(fy - b / 200) * 1.08883;
  const out = (v: number) => clamp(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055), 0, 255);
  return [out(3.2406 * x - 1.5372 * y - 0.4986 * z), out(-0.9689 * x + 1.8758 * y + 0.0415 * z), out(0.0557 * x - 0.204 * y + 1.057 * z)];
}

export const luminance = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Deterministic hash in [0, 1) for procedural glitter. */
export const hash2 = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Picks the tip direction for a nail axis when it is ambiguous: prefer the
 * hint (from hand landmarks), otherwise assume fingers point up the image.
 */
export function orientAxis(u: Vec, hint?: Vec | null): Vec {
  if (hint && dot(u, hint) < 0) return scale(u, -1);
  if (hint) return u;
  if (Math.abs(u.y) > 0.2) return u.y < 0 ? u : scale(u, -1);
  return u.x > 0 ? u : scale(u, -1);
}

/** Mean of `values` between the given quantiles (robust average). */
export function trimmedMean(values: number[], lo = 0.1, hi = 0.9): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const a = Math.floor(sorted.length * lo);
  const b = Math.max(a + 1, Math.ceil(sorted.length * hi));
  let sum = 0;
  for (let i = a; i < b; i++) sum += sorted[i];
  return sum / (b - a);
}
