import type { Point3D } from '../types/handTracking';

/**
 * 1-Euro Filter for low-latency, jitter-free landmark stabilization.
 * Adapts cutoff frequency dynamically based on movement speed:
 * - High smoothing when the hand is steady (eliminates webcam micro-jitter)
 * - Low latency when the hand moves rapidly
 */
class OneEuroScalarFilter {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  private initialized = false;
  private xPrev = 0;
  private dxPrev = 0;
  private tPrev = 0;

  constructor(minCutoff = 1.6, beta = 0.35, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset(): void {
    this.initialized = false;
    this.xPrev = 0;
    this.dxPrev = 0;
    this.tPrev = 0;
  }

  private smoothingFactor(te: number, cutoff: number): number {
    const r = 2 * Math.PI * cutoff * te;
    return r / (r + 1);
  }

  filter(value: number, timestampSec: number): number {
    if (!this.initialized) {
      this.initialized = true;
      this.xPrev = value;
      this.dxPrev = 0;
      this.tPrev = timestampSec;
      return value;
    }

    const te = Math.max(timestampSec - this.tPrev, 1 / 240);
    this.tPrev = timestampSec;

    const aD = this.smoothingFactor(te, this.dCutoff);
    const dx = (value - this.xPrev) / te;
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = this.smoothingFactor(te, cutoff);
    const xHat = a * value + (1 - a) * this.xPrev;

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }
}

export class LandmarkBankFilter {
  private readonly filters: Array<{
    x: OneEuroScalarFilter;
    y: OneEuroScalarFilter;
    z: OneEuroScalarFilter;
  }>;

  constructor(count = 21, minCutoff = 1.7, beta = 0.42) {
    this.filters = Array.from({ length: count }, () => ({
      x: new OneEuroScalarFilter(minCutoff, beta),
      y: new OneEuroScalarFilter(minCutoff, beta),
      z: new OneEuroScalarFilter(minCutoff * 0.85, beta * 0.85),
    }));
  }

  reset(): void {
    for (const f of this.filters) {
      f.x.reset();
      f.y.reset();
      f.z.reset();
    }
  }

  filterInPlace(target: Point3D[], source: readonly Point3D[], timestampMs: number): void {
    const tSec = timestampMs * 0.001;
    const len = Math.min(target.length, source.length, this.filters.length);
    for (let i = 0; i < len; i++) {
      const f = this.filters[i];
      const s = source[i];
      target[i].x = f.x.filter(s.x, tSec);
      target[i].y = f.y.filter(s.y, tSec);
      target[i].z = f.z.filter(s.z, tSec);
    }
  }
}
