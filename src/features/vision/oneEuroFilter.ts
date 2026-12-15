/**
 * One Euro filter (Casiez, Roussel & Vogel, CHI 2012).
 * A speed-adaptive low-pass filter: heavy smoothing when the signal is slow
 * (kills jitter), light smoothing when it moves fast (kills lag).
 * Timestamps are in seconds.
 */

export interface OneEuroParams {
  /** Minimum cutoff frequency (Hz). Lower = smoother at rest. */
  minCutoff?: number;
  /** Speed coefficient. Higher = less lag on fast motion. */
  beta?: number;
  /** Cutoff frequency for the derivative (Hz). */
  dCutoff?: number;
}

const smoothingFactor = (dt: number, cutoff: number) => {
  const r = 2 * Math.PI * cutoff * dt;
  return r / (r + 1);
};

export class OneEuroFilter {
  minCutoff: number;
  beta: number;
  dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor({ minCutoff = 1, beta = 0, dCutoff = 1 }: OneEuroParams = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  /** Filter `x` sampled at time `t` (seconds). */
  filter(x: number, t: number): number {
    if (!Number.isFinite(x)) return this.xPrev ?? x;
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.tPrev = t;
      this.dxPrev = 0;
      return x;
    }
    let dt = t - this.tPrev;
    // Non-increasing or absurd timestamps: assume ~60 Hz rather than dividing by zero.
    if (!(dt > 0) || dt > 5) dt = 1 / 60;
    const dx = (x - this.xPrev) / dt;
    const aD = smoothingFactor(dt, this.dCutoff);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingFactor(dt, cutoff);
    const xHat = a * x + (1 - a) * this.xPrev;
    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = t;
    return xHat;
  }

  get value(): number | null {
    return this.xPrev;
  }

  reset(): void {
    this.xPrev = null;
    this.tPrev = null;
    this.dxPrev = 0;
  }
}

/** Wrap an angle to (-PI, PI]. */
export const wrapAngle = (a: number): number => {
  let r = a % (2 * Math.PI);
  if (r <= -Math.PI) r += 2 * Math.PI;
  if (r > Math.PI) r -= 2 * Math.PI;
  return r;
};

/** One Euro filter for angles (radians) that handles the ±PI wrap-around. */
export class AngleOneEuroFilter {
  private inner: OneEuroFilter;
  private unwrappedPrev: number | null = null;

  constructor(params: OneEuroParams = {}) {
    this.inner = new OneEuroFilter(params);
  }

  filter(angle: number, t: number): number {
    let a = angle;
    if (this.unwrappedPrev !== null) {
      // Pick the representation of `angle` closest to the previous one.
      a = this.unwrappedPrev + wrapAngle(angle - this.unwrappedPrev);
    }
    this.unwrappedPrev = a;
    return wrapAngle(this.inner.filter(a, t));
  }

  reset(): void {
    this.inner.reset();
    this.unwrappedPrev = null;
  }
}

export interface Point2 {
  x: number;
  y: number;
}
export interface Point3 extends Point2 {
  z: number;
}

/** Filters 2D points component-wise. */
export class OneEuroFilter2D {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;
  constructor(params: OneEuroParams = {}) {
    this.fx = new OneEuroFilter(params);
    this.fy = new OneEuroFilter(params);
  }
  filter(p: Point2, t: number): Point2 {
    return { x: this.fx.filter(p.x, t), y: this.fy.filter(p.y, t) };
  }
  reset(): void {
    this.fx.reset();
    this.fy.reset();
  }
}

/** Filters 3D points component-wise. */
export class OneEuroFilter3D {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;
  private fz: OneEuroFilter;
  constructor(params: OneEuroParams = {}) {
    this.fx = new OneEuroFilter(params);
    this.fy = new OneEuroFilter(params);
    this.fz = new OneEuroFilter(params);
  }
  filter(p: Point3, t: number): Point3 {
    return { x: this.fx.filter(p.x, t), y: this.fy.filter(p.y, t), z: this.fz.filter(p.z, t) };
  }
  reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }
}
