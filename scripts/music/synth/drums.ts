/**
 * Synthesized drums. Each function renders one hit, starting at sample 0, into a new
 * buffer that the arranger places on the grid. Noise comes from the seeded PRNG passed
 * in, so every hit is reproducible.
 */
import { SR, stereo, type Stereo } from './core.ts';
import { percussive } from './env.ts';
import { svf } from './filter.ts';
import { square } from './osc.ts';
import type { Rng } from './rng.ts';

export interface KickOptions {
  /** Final body pitch, Hz. */
  tune: number;
  /** Start pitch of the pitch sweep, Hz. */
  sweepFrom: number;
  /** Body decay time constant, seconds. */
  decay: number;
}

export const DEFAULT_KICK: KickOptions = { tune: 47, sweepFrom: 170, decay: 0.2 };

/** Sine kick with a fast pitch drop, a click transient and gentle saturation. */
export function kick(rng: Rng, o: KickOptions = DEFAULT_KICK): Float32Array {
  const n = Math.round(0.55 * SR);
  const out = new Float32Array(n);
  const hp = svf('high');
  hp.set(1800, 0);
  let phase = 0;
  const drive = 1.8;
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = o.tune + (o.sweepFrom - o.tune) * Math.exp(-t / 0.032);
    phase += f / SR;
    const tail = t < 0.4 ? 1 : Math.max(0, 1 - (t - 0.4) / 0.15);
    const body = Math.sin(2 * Math.PI * phase) * percussive(t, o.decay, 0.0006) * tail;
    const click = hp.process(rng.bipolar()) * percussive(t, 0.0018, 0.0002) * 0.55;
    out[i] = Math.tanh(drive * (body + click)) / norm;
  }
  return out;
}

/** Hand clap: three quick noise bursts and a band-passed tail. */
export function clap(rng: Rng): Float32Array {
  const n = Math.round(0.4 * SR);
  const out = new Float32Array(n);
  const bp = svf('band');
  bp.set(1250, 0.35);
  const hp = svf('high');
  hp.set(500, 0);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let e = 0;
    for (const off of [0, 0.0095, 0.019]) e += percussive(t - off, 0.0045, 0.0003);
    e += 0.85 * percussive(t - 0.027, 0.095, 0.001);
    out[i] = hp.process(bp.process(rng.bipolar())) * e * 2.2;
  }
  return out;
}

/** Snare: a tuned body plus bright noise. `pitch` scales the body (builds rise). */
export function snare(rng: Rng, pitch = 1, length = 0.22): Float32Array {
  const n = Math.round(length * SR);
  const out = new Float32Array(n);
  const hp = svf('high');
  hp.set(1400, 0.1);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = (190 + 60 * Math.exp(-t / 0.02)) * pitch;
    phase += f / SR;
    const body = Math.sin(2 * Math.PI * phase) * percussive(t, 0.05, 0.0005);
    const snap = hp.process(rng.bipolar()) * percussive(t, 0.075, 0.0005);
    out[i] = 0.55 * body + 0.75 * snap;
  }
  return out;
}

// TR-808-style metallic partials.
const METAL = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0];

/** Hi-hat: metallic square cluster + noise, high-passed. `decay` in seconds. */
export function hat(rng: Rng, decay: number, tone = 8000): Float32Array {
  const n = Math.round(Math.min(1.2, decay * 6 + 0.02) * SR);
  const out = new Float32Array(n);
  const oscs = METAL.map((_, k) => square((((k * 0.137) % 1) + rng.next() * 0.01) % 1));
  const bp = svf('band');
  bp.set(tone * 1.2, 0.3);
  const hp = svf('high');
  hp.set(tone, 0.2);
  // Top cut: white noise is very bright above 12 kHz; keep the hats silky, not hissy.
  const top = svf('low');
  top.set(12_500, 0);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let m = 0;
    for (let k = 0; k < oscs.length; k++)
      m += (oscs[k] as ReturnType<typeof square>).tick((METAL[k] as number) * 1.7);
    const src = 0.35 * bp.process(m / 6) + 0.8 * rng.bipolar();
    out[i] = top.process(hp.process(src)) * percussive(t, decay, 0.0004);
  }
  return out;
}

/** Crash cymbal: wide stereo noise + metal, long decay. */
export function crash(rng: Rng, decay = 0.9, length = 3.0): Stereo {
  const n = Math.round(length * SR);
  const out = stereo(n);
  const rl = rng.fork(1);
  const rr = rng.fork(2);
  const hl = svf('high');
  const hr = svf('high');
  hl.set(3200, 0.15);
  hr.set(3400, 0.15);
  const tl = svf('low');
  const tr = svf('low');
  tl.set(11_000, 0);
  tr.set(11_500, 0);
  const oscs = METAL.map((_, k) => square((k * 0.29) % 1));
  const bp = svf('band');
  bp.set(6500, 0.4);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let m = 0;
    for (let k = 0; k < oscs.length; k++)
      m += (oscs[k] as ReturnType<typeof square>).tick((METAL[k] as number) * 2.9);
    const metal = bp.process(m / 6) * 0.5;
    const e = percussive(t, decay, 0.0008) * (1 - t / length);
    const shimmer = 0.6 + 0.4 * Math.exp(-t / 0.08);
    out.l[i] = tl.process(hl.process(rl.bipolar() * shimmer + metal)) * e;
    out.r[i] = tr.process(hr.process(rr.bipolar() * shimmer + metal)) * e;
  }
  return out;
}

/**
 * Impact boom for the big hits: a deep sine drop plus a dark noise downlifter.
 * Returns stereo (the noise is decorrelated per side).
 */
export function boom(rng: Rng, length = 2.4): Stereo {
  const n = Math.round(length * SR);
  const out = stereo(n);
  const ll = svf('low');
  const lr = svf('low');
  const rl = rng.fork(11);
  const rr = rng.fork(12);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    if ((i & 31) === 0) {
      const c = 6000 * Math.exp(-t / 0.35) + 180;
      ll.set(c, 0.2);
      lr.set(c, 0.2);
    }
    const f = 32 + 58 * Math.exp(-t / 0.12);
    phase += f / SR;
    const fadeOut = t > length - 0.3 ? (length - t) / 0.3 : 1;
    const sub = Math.sin(2 * Math.PI * phase) * percussive(t, 0.65, 0.001) * fadeOut;
    const air = percussive(t, 0.5, 0.002) * 0.5 * fadeOut;
    out.l[i] = sub + ll.process(rl.bipolar()) * air;
    out.r[i] = sub + lr.process(rr.bipolar()) * air;
  }
  return out;
}
