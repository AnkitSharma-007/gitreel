/**
 * Time-based effects: a ping-pong stereo delay and a Freeverb-style reverb
 * (Schroeder: 8 damped combs + 4 allpasses per channel, decorrelated by a stereo
 * spread). Both render a wet-only return from a send buffer.
 */
import { SR, stereo, type Stereo } from './core.ts';
import { svf } from './filter.ts';

export interface DelayOptions {
  /** Delay time, seconds. */
  time: number;
  /** Feedback 0..0.9. */
  feedback: number;
  /** Low-pass in the feedback path, Hz (darker repeats). */
  tone: number;
}

/**
 * Ping-pong delay: the (mono-summed) input echoes on the left first, then bounces to
 * the right and back. Returns the wet signal only.
 */
export function pingPongDelay(send: Stereo, opts: DelayOptions): Stereo {
  const n = send.l.length;
  const out = stereo(n);
  const d = Math.max(1, Math.round(opts.time * SR));
  const bl = new Float32Array(d);
  const br = new Float32Array(d);
  const lpL = svf('low');
  const lpR = svf('low');
  lpL.set(opts.tone, 0);
  lpR.set(opts.tone, 0);
  let idx = 0;
  for (let i = 0; i < n; i++) {
    const yl = bl[idx] as number;
    const yr = br[idx] as number;
    const inMono = ((send.l[i] as number) + (send.r[i] as number)) * 0.5;
    // Cross-feed: L feeds R and R feeds L, so repeats alternate sides.
    bl[idx] = lpL.process(inMono + yr * opts.feedback);
    br[idx] = lpR.process(yl * opts.feedback);
    out.l[i] = yl;
    out.r[i] = yr;
    idx++;
    if (idx >= d) idx = 0;
  }
  return out;
}

export interface ReverbOptions {
  /** 0..1, maps to comb feedback 0.7..0.98. */
  room: number;
  /** 0..1 high-frequency damping in the combs. */
  damp: number;
  /** Pre-delay, seconds. */
  predelay: number;
  /** High-pass on the reverb input, Hz (keeps the low end dry). */
  lowCut: number;
}

// Freeverb tunings (samples at 44.1 kHz), scaled to 48 kHz below.
const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES = [556, 441, 341, 225];
const SPREAD = 23;

function scaled(len: number): number {
  return Math.round((len * SR) / 44_100);
}

/** Flushes values too small to hear, to avoid denormal slowdowns in long tails. */
function flush(x: number): number {
  return x > -1e-20 && x < 1e-20 ? 0 : x;
}

function channel(
  input: Float32Array,
  out: Float32Array,
  spread: number,
  opts: ReverbOptions,
): void {
  const feedback = 0.7 + 0.28 * opts.room;
  const damp1 = 0.4 * opts.damp;
  const damp2 = 1 - damp1;
  const combs = COMBS.map((c) => ({ buf: new Float32Array(scaled(c + spread)), idx: 0, store: 0 }));
  const aps = ALLPASSES.map((a) => ({ buf: new Float32Array(scaled(a + spread)), idx: 0 }));
  const n = input.length;
  for (let i = 0; i < n; i++) {
    const x = (input[i] as number) * 0.015;
    let acc = 0;
    for (const c of combs) {
      const y = c.buf[c.idx] as number;
      c.store = flush(y * damp2 + c.store * damp1);
      c.buf[c.idx] = x + c.store * feedback;
      if (++c.idx >= c.buf.length) c.idx = 0;
      acc += y;
    }
    for (const a of aps) {
      const b = a.buf[a.idx] as number;
      a.buf[a.idx] = flush(acc + b * 0.5);
      acc = b - acc;
      if (++a.idx >= a.buf.length) a.idx = 0;
    }
    out[i] = acc;
  }
}

/** Freeverb-style stereo reverb. Returns the wet signal only. */
export function reverb(send: Stereo, opts: ReverbOptions): Stereo {
  const n = send.l.length;
  const pre = Math.round(opts.predelay * SR);
  // Mono input, pre-delayed and high-passed.
  const input = new Float32Array(n);
  const hp = svf('high');
  hp.set(opts.lowCut, 0);
  for (let i = 0; i < n; i++) {
    const j = i - pre;
    const x = j >= 0 ? ((send.l[j] as number) + (send.r[j] as number)) * 0.5 : 0;
    input[i] = hp.process(x);
  }
  const out = stereo(n);
  channel(input, out.l, 0, opts);
  channel(input, out.r, SPREAD, opts);
  return out;
}
