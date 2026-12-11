/**
 * Oscillators: band-limited (PolyBLEP) saw and square, sine, two-operator FM, noise.
 * Each oscillator is a tiny stateful object; call `tick(freqHz)` once per sample.
 */
import { SR } from './core.ts';
import type { Rng } from './rng.ts';

/** PolyBLEP residual for a unit step at phase 0, with phase increment `dt`. */
export function polyBlep(phase: number, dt: number): number {
  if (phase < dt) {
    const x = phase / dt;
    return x + x - x * x - 1;
  }
  if (phase > 1 - dt) {
    const x = (phase - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

export interface Osc {
  tick(freq: number): number;
}

/** Band-limited sawtooth in [−1, 1]. `phase0` in [0, 1). */
export function saw(phase0 = 0): Osc {
  let phase = phase0;
  return {
    tick(freq: number): number {
      const dt = Math.min(0.5, freq / SR);
      const y = 2 * phase - 1 - polyBlep(phase, dt);
      phase += dt;
      if (phase >= 1) phase -= 1;
      return y;
    },
  };
}

/** Band-limited square (pulse width 0.5) in [−1, 1]. */
export function square(phase0 = 0): Osc {
  let phase = phase0;
  return {
    tick(freq: number): number {
      const dt = Math.min(0.5, freq / SR);
      let y = phase < 0.5 ? 1 : -1;
      y += polyBlep(phase, dt);
      let p2 = phase + 0.5;
      if (p2 >= 1) p2 -= 1;
      y -= polyBlep(p2, dt);
      phase += dt;
      if (phase >= 1) phase -= 1;
      return y;
    },
  };
}

export function sine(phase0 = 0): Osc {
  let phase = phase0;
  return {
    tick(freq: number): number {
      const y = Math.sin(2 * Math.PI * phase);
      phase += freq / SR;
      if (phase >= 1) phase -= Math.floor(phase);
      return y;
    },
  };
}

/**
 * Two-operator FM (phase modulation): `sin(2π·fc·t + index·sin(2π·ratio·fc·t))`.
 * `tick(freq, index)` takes the modulation index per sample so it can decay.
 */
export function fm(ratio: number): { tick(freq: number, index: number): number } {
  let pc = 0;
  let pm = 0;
  return {
    tick(freq: number, index: number): number {
      const y = Math.sin(2 * Math.PI * pc + index * Math.sin(2 * Math.PI * pm));
      pc += freq / SR;
      pm += (freq * ratio) / SR;
      if (pc >= 1) pc -= Math.floor(pc);
      if (pm >= 1) pm -= Math.floor(pm);
      return y;
    },
  };
}

/** White noise in [−1, 1) from the seeded PRNG. */
export function noise(rng: Rng): { tick(): number } {
  return { tick: () => rng.bipolar() };
}
