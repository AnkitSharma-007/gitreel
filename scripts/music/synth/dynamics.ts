/**
 * Dynamics: kick-keyed sidechain ducking, a soft-knee bus compressor, a soft clipper and
 * a lookahead true-peak limiter. All offline (whole-buffer) processors.
 */
import { clamp, dbToGain, gainToDb, SR, type Stereo } from './core.ts';
import { onePoleCoef } from './filter.ts';
import { truePeakEnvelope } from './loudness.ts';

/**
 * Envelope follower on a key signal (e.g. the kick bus), normalized so the loudest
 * key peak maps to 1. Attack/release are one-pole time constants in seconds.
 */
export function keyEnvelope(key: Stereo, attack: number, release: number): Float32Array {
  const n = key.l.length;
  const env = new Float32Array(n);
  const ca = onePoleCoef(attack);
  const cr = onePoleCoef(release);
  let e = 0;
  let max = 0;
  for (let i = 0; i < n; i++) {
    const x = Math.max(Math.abs(key.l[i] as number), Math.abs(key.r[i] as number));
    e = x > e ? ca * e + (1 - ca) * x : cr * e + (1 - cr) * x;
    env[i] = e;
    if (e > max) max = e;
  }
  if (max > 0) for (let i = 0; i < n; i++) env[i] = (env[i] as number) / max;
  return env;
}

/**
 * Sidechain ducking: multiplies `buf` by `1 − depth·shape(env)`. `env` comes from
 * `keyEnvelope` (0..1). `depth` 0..1 (0.9 ≈ −20 dB at the kick).
 */
export function duck(buf: Stereo, env: Float32Array, depth: number): void {
  for (let i = 0; i < buf.l.length; i++) {
    // A gentle curve so ducking holds through the kick body, then breathes back.
    const k = Math.sqrt(clamp(env[i] as number, 0, 1));
    const g = 1 - depth * k;
    buf.l[i] = (buf.l[i] as number) * g;
    buf.r[i] = (buf.r[i] as number) * g;
  }
}

export interface CompressorOptions {
  thresholdDb: number;
  ratio: number;
  /** Soft knee width, dB. */
  kneeDb: number;
  attack: number;
  release: number;
  makeupDb: number;
}

/** Feed-forward, stereo-linked, soft-knee compressor (log-domain gain smoothing). */
export function compress(buf: Stereo, o: CompressorOptions): void {
  const ca = onePoleCoef(o.attack);
  const cr = onePoleCoef(o.release);
  const makeup = dbToGain(o.makeupDb);
  let grDb = 0;
  for (let i = 0; i < buf.l.length; i++) {
    const l = buf.l[i] as number;
    const r = buf.r[i] as number;
    const x = gainToDb(Math.max(Math.abs(l), Math.abs(r), 1e-9));
    const over = x - o.thresholdDb;
    let target = 0;
    if (2 * over > o.kneeDb) target = over * (1 / o.ratio - 1);
    else if (2 * over > -o.kneeDb) {
      const u = over + o.kneeDb / 2;
      target = ((1 / o.ratio - 1) * u * u) / (2 * o.kneeDb);
    }
    // More reduction = attack; less = release.
    grDb = target < grDb ? ca * grDb + (1 - ca) * target : cr * grDb + (1 - cr) * target;
    const g = dbToGain(grDb) * makeup;
    buf.l[i] = l * g;
    buf.r[i] = r * g;
  }
}

/**
 * Soft clipper: transparent below `threshold`, then a tanh knee that never exceeds 1.
 */
export function softClip(buf: Stereo, threshold = 0.8): void {
  const t = clamp(threshold, 0.1, 0.99);
  const k = 1 - t;
  const f = (x: number): number => {
    const a = Math.abs(x);
    if (a <= t) return x;
    const y = t + k * Math.tanh((a - t) / k);
    return x < 0 ? -y : y;
  };
  for (let i = 0; i < buf.l.length; i++) {
    buf.l[i] = f(buf.l[i] as number);
    buf.r[i] = f(buf.r[i] as number);
  }
}

/**
 * Lookahead true-peak limiter. Computes the gain needed to keep the 4× oversampled peak
 * under `ceilingDb`, takes the minimum over a lookahead window, smooths the attack with
 * a box filter of the same length (so the gain is fully down when the peak arrives),
 * and releases exponentially. Offline, so no signal delay is needed.
 */
export function limit(buf: Stereo, ceilingDb: number, lookahead = 0.0015, release = 0.08): void {
  const n = buf.l.length;
  const ceiling = dbToGain(ceilingDb);
  const pl = truePeakEnvelope(buf.l);
  const pr = truePeakEnvelope(buf.r);
  const L = Math.max(1, Math.round(lookahead * SR));
  const req = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = Math.max(pl[i] as number, pr[i] as number);
    req[i] = p > ceiling ? ceiling / p : 1;
  }
  // Forward sliding minimum over [i, i + L] (monotonic deque).
  const minF = new Float32Array(n);
  const dq = new Int32Array(n + L + 1);
  let head = 0;
  let tail = 0;
  let next = 0;
  for (let i = 0; i < n; i++) {
    const hi = Math.min(n - 1, i + L);
    while (next <= hi) {
      while (tail > head && (req[dq[tail - 1] as number] as number) >= (req[next] as number))
        tail--;
      dq[tail++] = next++;
    }
    while ((dq[head] as number) < i) head++;
    minF[i] = req[dq[head] as number] as number;
  }
  // Backward box average of length L (attack smoothing), then release.
  const cr = onePoleCoef(release);
  let acc = 0;
  let g = 1;
  for (let i = 0; i < n; i++) {
    acc += minF[i] as number;
    if (i >= L) acc -= minF[i - L] as number;
    // Every minF in the window ending at a peak is ≤ that peak's required gain, so the
    // average is too: the gain is fully down on the peak sample.
    const target = acc / Math.min(i + 1, L);
    g = target < g ? target : Math.min(target, cr * g + (1 - cr));
    buf.l[i] = (buf.l[i] as number) * g;
    buf.r[i] = (buf.r[i] as number) * g;
  }
}
