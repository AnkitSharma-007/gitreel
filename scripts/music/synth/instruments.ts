/**
 * Pitched instruments and FX voices. Each renders one note from sample 0 into a new
 * buffer; the arranger places it.
 */
import { mtof, SR, stereo, type Stereo } from './core.ts';
import { type Adsr, adsr, adsrLength, percussive } from './env.ts';
import { svf } from './filter.ts';
import { fm, saw, sine, square } from './osc.ts';
import type { Rng } from './rng.ts';

/**
 * Supersaw pad note: three detuned saws spread left / centre / right. The pad bus
 * applies the filter sweep, so this voice is unfiltered apart from a gentle top cut.
 */
export function padNote(rng: Rng, midi: number, gate: number, env: Adsr, detuneCents = 9): Stereo {
  const n = Math.round(adsrLength(env, gate) * SR);
  const out = stereo(n);
  const f = mtof(midi);
  const ratios = [-detuneCents, 0, detuneCents].map((c) => Math.pow(2, c / 1200));
  const oscs = ratios.map(() => saw(rng.next()));
  const pans: [number, number][] = [
    [0.85, 0.3],
    [0.6, 0.6],
    [0.3, 0.85],
  ];
  const lp = [svf('low'), svf('low'), svf('low')];
  for (const p of lp) p.set(Math.min(12_000, f * 14), 0);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const a = adsr(env, t, gate);
    if (a === 0 && t > gate) continue;
    let l = 0;
    let r = 0;
    for (let k = 0; k < 3; k++) {
      const v = (lp[k] as ReturnType<typeof svf>).process(
        (oscs[k] as ReturnType<typeof saw>).tick(f * (ratios[k] as number)),
      );
      const pan = pans[k] as [number, number];
      l += v * pan[0];
      r += v * pan[1];
    }
    out.l[i] = l * a;
    out.r[i] = r * a;
  }
  return out;
}

export interface PluckOptions {
  /** Filter cutoff floor, Hz. */
  cutoff: number;
  /** Extra cutoff at the attack, Hz (decays fast). */
  envAmount: number;
  resonance: number;
  /** Amp decay time constant, seconds. */
  decay: number;
}

/** Arp pluck: saw + square through a resonant low-pass with a snappy envelope. */
export function pluck(rng: Rng, midi: number, gate: number, o: PluckOptions): Float32Array {
  const n = Math.round((gate + 0.25) * SR);
  const out = new Float32Array(n);
  const f = mtof(midi);
  const s = saw(rng.next());
  const q = square(rng.next());
  const lp = svf('low');
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    if ((i & 15) === 0) lp.set(o.cutoff + o.envAmount * Math.exp(-t / 0.05), o.resonance);
    const amp = percussive(t, o.decay, 0.002) * (t < gate ? 1 : Math.max(0, 1 - (t - gate) / 0.25));
    out[i] = lp.process(0.6 * s.tick(f) + 0.4 * q.tick(f * 1.002)) * amp;
  }
  return out;
}

export interface BassOptions {
  cutoff: number;
  envAmount: number;
  /** Level of the clean sine sub layer relative to the saw layer. */
  sub: number;
}

/** Bass note: saturated filtered saw plus a sine sub, short release. */
export function bassNote(rng: Rng, midi: number, gate: number, o: BassOptions): Float32Array {
  const rel = 0.03;
  const n = Math.round((gate + rel) * SR);
  const out = new Float32Array(n);
  const f = mtof(midi);
  const s = saw(rng.next());
  const sub = sine(0);
  const lp = svf('low');
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    if ((i & 15) === 0) lp.set(o.cutoff + o.envAmount * Math.exp(-t / 0.06), 0.25);
    const a = t < 0.003 ? t / 0.003 : t < gate ? 1 : Math.max(0, 1 - (t - gate) / rel);
    const v = lp.process(s.tick(f)) * 0.8 + sub.tick(f) * o.sub;
    out[i] = Math.tanh(1.4 * v) * a;
  }
  return out;
}

/** Long sub-only bass note (for outros and impacts). */
export function subNote(midi: number, length: number, tau: number): Float32Array {
  const n = Math.round(length * SR);
  const out = new Float32Array(n);
  const f = mtof(midi);
  const s = sine(0);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const fade = t > length - 0.2 ? (length - t) / 0.2 : 1;
    out[i] = s.tick(f) * percussive(t, tau, 0.004) * fade;
  }
  return out;
}

/**
 * FM bell: a 1:2 body (soft, glassy) with a 1:3.5 shimmer whose index decays faster.
 * `brightness` 0..1 scales both modulation indices.
 */
export function bell(midi: number, length: number, brightness = 0.6): Float32Array {
  const n = Math.round(length * SR);
  const out = new Float32Array(n);
  const f = mtof(midi);
  const body = fm(2);
  const shim = fm(3.5);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const fade = t > length - 0.1 ? (length - t) / 0.1 : 1;
    const i1 = brightness * 2.2 * Math.exp(-t / 0.35);
    const i2 = brightness * 1.6 * Math.exp(-t / 0.08);
    const v =
      body.tick(f, i1) * percussive(t, 0.9, 0.0015) +
      0.35 * shim.tick(f, i2) * percussive(t, 0.25, 0.0015);
    out[i] = v * fade;
  }
  return out;
}

/**
 * Riser: wide band-passed noise sweeping up plus a quiet saw gliding up an octave,
 * both swelling toward the end. Fades out over the last `tailCut` seconds so the
 * downbeat that follows lands on a clean transient.
 */
export function riser(rng: Rng, length: number, midi: number, tailCut = 0.04): Stereo {
  const n = Math.round(length * SR);
  const out = stereo(n);
  const rl = rng.fork(21);
  const rr = rng.fork(22);
  const bl = svf('band');
  const br = svf('band');
  const tone = saw(0);
  const tlp = svf('low');
  const f0 = mtof(midi);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const u = t / length;
    if ((i & 31) === 0) {
      const c = 250 * Math.pow(7000 / 250, u);
      bl.set(c, 0.55);
      br.set(c * 1.08, 0.55);
      tlp.set(400 + 5000 * u * u, 0.3);
    }
    const swell = u * u * (0.3 + 0.7 * u);
    const cut = t > length - tailCut ? Math.max(0, (length - t) / tailCut) : 1;
    const g = swell * cut;
    const tv = tlp.process(tone.tick(f0 * Math.pow(2, u))) * 0.25;
    out.l[i] = (bl.process(rl.bipolar()) + tv) * g;
    out.r[i] = (br.process(rr.bipolar()) + tv) * g;
  }
  return out;
}
