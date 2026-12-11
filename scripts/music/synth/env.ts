/** Envelopes. Times are in seconds since note-on. */

export interface Adsr {
  /** Attack, seconds (linear rise). */
  a: number;
  /** Decay, seconds (exponential-ish fall to sustain). */
  d: number;
  /** Sustain level 0..1. */
  s: number;
  /** Release, seconds (exponential-ish fall after the gate closes). */
  r: number;
}

/** Level of an ADSR at `t` for a note whose gate is held `gate` seconds. */
export function adsr(env: Adsr, t: number, gate: number): number {
  if (t < 0) return 0;
  const held = (u: number): number => {
    if (u < env.a) return env.a > 0 ? u / env.a : 1;
    const ud = u - env.a;
    if (env.d <= 0) return env.s;
    // A 5-time-constant exponential decay reaches the sustain in `d` seconds.
    return env.s + (1 - env.s) * Math.exp((-5 * ud) / env.d);
  };
  if (t < gate) return held(t);
  const atRelease = held(gate);
  const ur = t - gate;
  if (env.r <= 0) return 0;
  const v = atRelease * Math.exp((-5 * ur) / env.r);
  return ur >= env.r ? 0 : v * (1 - ur / env.r) ** 0.25;
}

/** Total audible length of an ADSR note with gate `gate`. */
export function adsrLength(env: Adsr, gate: number): number {
  return gate + env.r;
}

/** `exp(−t/τ)` with a short linear attack so the onset doesn't click. */
export function percussive(t: number, tau: number, attack = 0.001): number {
  if (t < 0) return 0;
  const a = attack > 0 && t < attack ? t / attack : 1;
  return a * Math.exp(-t / tau);
}
