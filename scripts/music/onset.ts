/**
 * Onset detection for the sync check: the drop (3.0 s) and the hit (21.0 s, or 9.0 s
 * in the 16 s edit) must each carry a transient energy peak within one AAC frame
 * (1024 samples ≈ 21.3 ms, budget ≤ 23 ms) of the cue.
 *
 * Method: pre-emphasize (first difference, so the jump is driven by the attack rather
 * than bass swells), then score each 64-sample hop by the rise (dB) in mean power of a
 * short window starting there (256 samples, 5.3 ms) over the longer reference window
 * just before it (1024 samples). The short window localizes the attack to a few ms;
 * the long reference keeps the score stable. The strongest rise near a cue is where
 * the transient starts.
 */

export interface OnsetCurve {
  /** Hop length, samples. */
  hop: number;
  win: number;
  ref: number;
  sampleRate: number;
  /** `rise[k]`: dB rise of the window starting at `k·hop` over the reference before it. */
  rise: Float32Array;
}

export function onsetCurve(
  channels: readonly Float32Array[],
  sampleRate: number,
  win = 256,
  ref = 1024,
  hop = 64,
): OnsetCurve {
  const n = channels[0]?.length ?? 0;
  // Prefix sums of pre-emphasized energy (summed over channels).
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (const ch of channels) {
      const x = (ch[i] as number) - 0.97 * (i > 0 ? (ch[i - 1] as number) : 0);
      e += x * x;
    }
    prefix[i + 1] = (prefix[i] as number) + e;
  }
  /** Mean power over `[a, a + len)`, clipped to the signal. */
  const power = (a: number, len: number): number => {
    const lo = Math.max(0, a);
    const hi = Math.min(n, a + len);
    return hi > lo ? ((prefix[hi] as number) - (prefix[lo] as number)) / (hi - lo) : 0;
  };
  const hops = Math.max(0, Math.floor(n / hop));
  const rise = new Float32Array(hops);
  const floor = 1e-10;
  for (let k = 0; k < hops; k++) {
    const a = k * hop;
    rise[k] = 10 * Math.log10((power(a, win) + floor) / (power(a - ref, ref) + floor));
  }
  return { hop, win, ref, sampleRate, rise };
}

export interface OnsetResult {
  cue: number;
  /** Detected onset time, seconds. */
  at: number;
  /** `at − cue`, milliseconds. */
  errorMs: number;
  /** Energy rise at the onset, dB. */
  riseDb: number;
  ok: boolean;
}

/**
 * Finds the strongest energy rise within ±`searchMs` of `cue` and checks it lies within
 * ±`toleranceMs` and rises at least `minRiseDb`.
 */
export function checkOnset(
  c: OnsetCurve,
  cue: number,
  { searchMs = 150, toleranceMs = 23, minRiseDb = 6 } = {},
): OnsetResult {
  const center = Math.round((cue * c.sampleRate) / c.hop);
  const span = Math.round((searchMs / 1000) * (c.sampleRate / c.hop));
  let best = -Infinity;
  let bestK = center;
  for (let k = Math.max(0, center - span); k <= Math.min(c.rise.length - 1, center + span); k++) {
    const v = c.rise[k] as number;
    if (v > best) {
      best = v;
      bestK = k;
    }
  }
  const at = (bestK * c.hop) / c.sampleRate;
  const errorMs = (at - cue) * 1000;
  return {
    cue,
    at: Math.round(at * 10000) / 10000,
    errorMs: Math.round(errorMs * 10) / 10,
    riseDb: Math.round(best * 10) / 10,
    ok: Math.abs(errorMs) <= toleranceMs && best >= minRiseDb,
  };
}
