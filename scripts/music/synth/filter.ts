/**
 * Filters: a resonant state-variable filter (Simper/Cytomic TPT form, stable under
 * fast cutoff sweeps) and a one-pole smoother.
 */
import { clamp, SR, type Stereo } from './core.ts';

export type FilterMode = 'low' | 'high' | 'band';

export interface Svf {
  /** Sets cutoff (Hz) and resonance (0 = none … 0.98 = near self-oscillation). */
  set(cutoff: number, resonance: number): void;
  process(x: number): number;
  reset(): void;
}

export function svf(mode: FilterMode): Svf {
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  let k = 2;
  let ic1 = 0;
  let ic2 = 0;
  return {
    set(cutoff: number, resonance: number): void {
      const fc = clamp(cutoff, 10, SR * 0.49);
      const g = Math.tan((Math.PI * fc) / SR);
      k = 2 - 2 * clamp(resonance, 0, 0.98);
      a1 = 1 / (1 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    },
    process(x: number): number {
      const v3 = x - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1;
      ic2 = 2 * v2 - ic2;
      if (mode === 'low') return v2;
      if (mode === 'band') return v1;
      return x - k * v1 - v2;
    },
    reset(): void {
      ic1 = 0;
      ic2 = 0;
    },
  };
}

/**
 * Filters a stereo buffer in place. `cutoffAt(seconds)` is sampled every 32 samples
 * (0.67 ms), which is smooth for any musical sweep and keeps `tan()` calls cheap.
 */
export function filterStereo(
  buf: Stereo,
  mode: FilterMode,
  cutoffAt: (t: number) => number,
  resonance = 0,
): void {
  const fl = svf(mode);
  const fr = svf(mode);
  const n = buf.l.length;
  for (let i = 0; i < n; i++) {
    if ((i & 31) === 0) {
      const c = cutoffAt(i / SR);
      fl.set(c, resonance);
      fr.set(c, resonance);
    }
    buf.l[i] = fl.process(buf.l[i] as number);
    buf.r[i] = fr.process(buf.r[i] as number);
  }
}

/** Filters a mono buffer in place with a fixed cutoff. */
export function filterMono(
  buf: Float32Array,
  mode: FilterMode,
  cutoff: number,
  resonance = 0,
): void {
  const f = svf(mode);
  f.set(cutoff, resonance);
  for (let i = 0; i < buf.length; i++) buf[i] = f.process(buf[i] as number);
}

/** One-pole low-pass coefficient for a time constant in seconds. */
export function onePoleCoef(tau: number): number {
  return tau > 0 ? Math.exp(-1 / (tau * SR)) : 0;
}
