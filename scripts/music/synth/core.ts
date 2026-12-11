/**
 * Shared basics for the offline synthesizer: sample rate, stereo buffers, unit
 * conversions and mixing helpers.
 *
 * Everything in `scripts/music/**` is plain TypeScript with erasable syntax only and
 * no npm dependencies, so `node scripts/music/compose.ts` runs it directly.
 */

export const SR = 48_000;

/** A stereo signal: two equally long channels. */
export interface Stereo {
  l: Float32Array;
  r: Float32Array;
}

export function stereo(length: number): Stereo {
  return { l: new Float32Array(length), r: new Float32Array(length) };
}

/** Seconds → whole samples (rounded, so beat-grid times stay exact at 48 kHz). */
export function samples(seconds: number): number {
  return Math.round(seconds * SR);
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  return gain > 0 ? 20 * Math.log10(gain) : -Infinity;
}

/** MIDI note → Hz (A4 = 69 = 440 Hz). */
export function mtof(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** Equal-power pan gains for `pan` in [−1, 1]. */
export function panGains(pan: number): [number, number] {
  const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

/** Adds `src` (mono) into `dst` at sample `offset`, panned. Out-of-range samples are dropped. */
export function addMono(dst: Stereo, src: Float32Array, offset: number, gain = 1, pan = 0): void {
  const [gl, gr] = panGains(pan);
  const n = dst.l.length;
  const from = Math.max(0, -offset);
  const to = Math.min(src.length, n - offset);
  for (let i = from; i < to; i++) {
    const v = (src[i] as number) * gain;
    dst.l[offset + i] = (dst.l[offset + i] as number) + v * gl;
    dst.r[offset + i] = (dst.r[offset + i] as number) + v * gr;
  }
}

/** Adds `src` (stereo) into `dst` at sample `offset`. */
export function addStereo(dst: Stereo, src: Stereo, offset = 0, gain = 1): void {
  const n = dst.l.length;
  const from = Math.max(0, -offset);
  const to = Math.min(src.l.length, n - offset);
  for (let i = from; i < to; i++) {
    dst.l[offset + i] = (dst.l[offset + i] as number) + (src.l[i] as number) * gain;
    dst.r[offset + i] = (dst.r[offset + i] as number) + (src.r[i] as number) * gain;
  }
}

export function scale(buf: Stereo, gain: number): void {
  for (let i = 0; i < buf.l.length; i++) {
    buf.l[i] = (buf.l[i] as number) * gain;
    buf.r[i] = (buf.r[i] as number) * gain;
  }
}

/** Multiplies both channels by `gainAt(i)` per sample. */
export function applyGain(buf: Stereo, gainAt: (i: number) => number): void {
  for (let i = 0; i < buf.l.length; i++) {
    const g = gainAt(i);
    buf.l[i] = (buf.l[i] as number) * g;
    buf.r[i] = (buf.r[i] as number) * g;
  }
}

export function peak(buf: Stereo): number {
  let p = 0;
  for (let i = 0; i < buf.l.length; i++) {
    const a = Math.abs(buf.l[i] as number);
    const b = Math.abs(buf.r[i] as number);
    if (a > p) p = a;
    if (b > p) p = b;
  }
  return p;
}

/** RMS of both channels over `[start, end)` samples. */
export function rms(buf: Stereo, start = 0, end = buf.l.length): number {
  let s = 0;
  const a = Math.max(0, start);
  const b = Math.min(buf.l.length, end);
  for (let i = a; i < b; i++) {
    const l = buf.l[i] as number;
    const r = buf.r[i] as number;
    s += l * l + r * r;
  }
  return b > a ? Math.sqrt(s / (2 * (b - a))) : 0;
}

/** Linear interpolation through `[time, value]` breakpoints (held flat outside). */
export function curve(points: readonly (readonly [number, number])[]): (t: number) => number {
  return (t: number) => {
    const first = points[0];
    if (!first) return 0;
    if (t <= first[0]) return first[1];
    for (let k = 1; k < points.length; k++) {
      const p = points[k] as readonly [number, number];
      const q = points[k - 1] as readonly [number, number];
      if (t <= p[0]) {
        const span = p[0] - q[0];
        return span > 0 ? q[1] + ((t - q[0]) / span) * (p[1] - q[1]) : p[1];
      }
    }
    return (points[points.length - 1] as readonly [number, number])[1];
  };
}

/** Exponential interpolation (for frequencies): like `curve`, but linear in log space. */
export function expCurve(points: readonly (readonly [number, number])[]): (t: number) => number {
  const lin = curve(points.map(([t, v]) => [t, Math.log(v)] as const));
  return (t: number) => Math.exp(lin(t));
}
