/**
 * Loudness and peak metering: ITU-R BS.1770-4 integrated loudness (K-weighting,
 * 400 ms blocks with 75 % overlap, absolute −70 LUFS and relative −10 LU gates) and a
 * 4× oversampled true-peak estimate. Used to master the WAV close to the delivery
 * target (−14 LUFS, true peak ≤ −1 dBTP) before ffmpeg's `loudnorm` pass, and by tests.
 */
import { SR, type Stereo } from './core.ts';

// BS.1770 K-weighting coefficients at 48 kHz.
const SHELF_B = [1.53512485958697, -2.69169618940638, 1.19839281085285] as const;
const SHELF_A = [-1.69065929318241, 0.73248077421585] as const;
const HP_B = [1.0, -2.0, 1.0] as const;
const HP_A = [-1.99004745483398, 0.99007225036621] as const;

function biquad(
  x: Float32Array,
  b: readonly [number, number, number],
  a: readonly [number, number],
): Float64Array {
  const y = new Float64Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i] as number;
    const y0 = b[0] * x0 + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    y[i] = y0;
  }
  return y;
}

function kWeighted(ch: Float32Array): Float64Array {
  const s = biquad(ch, SHELF_B, SHELF_A);
  return biquad(Float32Array.from(s), HP_B, HP_A);
}

/**
 * Integrated loudness (LUFS) of `buf` over `[start, end)` seconds. Returns −Infinity for
 * silence or a window shorter than one 400 ms block.
 */
export function integratedLoudness(buf: Stereo, start = 0, end = buf.l.length / SR): number {
  const a = Math.max(0, Math.round(start * SR));
  const b = Math.min(buf.l.length, Math.round(end * SR));
  if (b - a < Math.round(0.4 * SR)) return -Infinity;
  const kl = kWeighted(buf.l.subarray(a, b));
  const kr = kWeighted(buf.r.subarray(a, b));
  const block = Math.round(0.4 * SR);
  const step = Math.round(0.1 * SR);
  const powers: number[] = [];
  for (let s = 0; s + block <= kl.length; s += step) {
    let sum = 0;
    for (let i = s; i < s + block; i++) {
      const l = kl[i] as number;
      const r = kr[i] as number;
      sum += l * l + r * r;
    }
    powers.push(sum / block);
  }
  const lufs = (p: number): number => -0.691 + 10 * Math.log10(p);
  const abs = powers.filter((p) => p > 0 && lufs(p) > -70);
  if (abs.length === 0) return -Infinity;
  const meanAbs = abs.reduce((x, y) => x + y, 0) / abs.length;
  const relGate = lufs(meanAbs) - 10;
  const rel = abs.filter((p) => lufs(p) > relGate);
  const mean = rel.reduce((x, y) => x + y, 0) / rel.length;
  return lufs(mean);
}

// 4× oversampling interpolator: windowed-sinc, 16 taps per phase (phases 1/4, 2/4, 3/4).
const TAPS = 8;
const PHASES: Float64Array[] = [1, 2, 3].map((p) => {
  const frac = p / 4;
  const h = new Float64Array(2 * TAPS);
  for (let k = -TAPS + 1; k <= TAPS; k++) {
    const x = frac - k;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS + 0.5));
    h[k + TAPS - 1] = sinc * w;
  }
  return h;
});

/**
 * Per-sample true-peak envelope of one channel: `max(|x[n]|, |x(n + p/4)|)` for
 * p = 1..3, i.e. the largest magnitude in `[n, n + 1)` after 4× upsampling.
 */
export function truePeakEnvelope(ch: Float32Array): Float32Array {
  const n = ch.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let m = Math.abs(ch[i] as number);
    for (const h of PHASES) {
      let acc = 0;
      for (let k = -TAPS + 1; k <= TAPS; k++) {
        const j = i + k;
        if (j >= 0 && j < n) acc += (ch[j] as number) * (h[k + TAPS - 1] as number);
      }
      const a = Math.abs(acc);
      if (a > m) m = a;
    }
    out[i] = m;
  }
  return out;
}

/** True peak of a stereo buffer in dBTP (4× oversampled estimate). */
export function truePeakDb(buf: Stereo): number {
  let m = 0;
  for (const ch of [buf.l, buf.r]) {
    const env = truePeakEnvelope(ch);
    for (let i = 0; i < env.length; i++) if ((env[i] as number) > m) m = env[i] as number;
  }
  return m > 0 ? 20 * Math.log10(m) : -Infinity;
}
