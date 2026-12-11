import { describe, expect, it } from 'vitest';

import { dbToGain, mtof, SR, stereo, type Stereo } from '../../../scripts/music/synth/core.ts';
import { limit, softClip } from '../../../scripts/music/synth/dynamics.ts';
import { adsr } from '../../../scripts/music/synth/env.ts';
import { svf } from '../../../scripts/music/synth/filter.ts';
import { reverb } from '../../../scripts/music/synth/fx.ts';
import { integratedLoudness, truePeakDb } from '../../../scripts/music/synth/loudness.ts';
import { saw, square } from '../../../scripts/music/synth/osc.ts';
import { createRng } from '../../../scripts/music/synth/rng.ts';
import { decodeWav, encodeWav24 } from '../../../scripts/music/synth/wav.ts';

function sineStereo(freq: number, seconds: number, amp: number): Stereo {
  const n = Math.round(seconds * SR);
  const s = stereo(n);
  for (let i = 0; i < n; i++) {
    const v = amp * Math.sin((2 * Math.PI * freq * i) / SR);
    s.l[i] = v;
    s.r[i] = v;
  }
  return s;
}

describe('rng', () => {
  it('is deterministic per seed and differs across seeds', () => {
    const a = createRng(7);
    const b = createRng(7);
    const c = createRng(8);
    const xs = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(xs);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(xs);
  });

  it('stays in range and forks independently of draw order', () => {
    const r = createRng(1);
    for (let i = 0; i < 1000; i++) {
      const x = r.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
    expect(createRng(1).fork(3).next()).toBe(r.fork(3).next());
  });
});

describe('oscillators', () => {
  it.each([
    ['saw', saw],
    ['square', square],
  ] as const)('%s is bounded and has the right pitch', (_name, make) => {
    const o = make(0);
    const f = 220;
    let crossings = 0;
    let prev = o.tick(f);
    let max = 0;
    for (let i = 1; i < SR; i++) {
      const y = o.tick(f);
      max = Math.max(max, Math.abs(y));
      if (prev < 0 && y >= 0) crossings++;
      prev = y;
    }
    expect(max).toBeLessThanOrEqual(1.1);
    expect(Math.abs(crossings - f)).toBeLessThanOrEqual(1);
  });

  it('mtof maps A4 to 440 Hz', () => {
    expect(mtof(69)).toBe(440);
    expect(mtof(81)).toBeCloseTo(880, 9);
  });
});

describe('envelope and filter', () => {
  it('ADSR rises, sustains and releases to 0', () => {
    const env = { a: 0.01, d: 0.1, s: 0.5, r: 0.2 };
    expect(adsr(env, 0, 1)).toBe(0);
    expect(adsr(env, 0.01, 1)).toBeCloseTo(1, 6);
    expect(adsr(env, 0.9, 1)).toBeCloseTo(0.5, 2);
    expect(adsr(env, 1.15, 1)).toBeGreaterThan(0);
    expect(adsr(env, 1.21, 1)).toBe(0);
  });

  it('low-pass passes lows and attenuates highs', () => {
    const level = (freq: number): number => {
      const f = svf('low');
      f.set(500, 0);
      let s = 0;
      for (let i = 0; i < SR / 2; i++) {
        const y = f.process(Math.sin((2 * Math.PI * freq * i) / SR));
        if (i > SR / 4) s += y * y;
      }
      return s;
    };
    expect(level(5000) / level(100)).toBeLessThan(0.001);
  });
});

describe('loudness', () => {
  it('measures a stereo 1 kHz sine at −20 dBFS as about −20 LUFS (BS.1770)', () => {
    const lufs = integratedLoudness(sineStereo(1000, 3, dbToGain(-20)));
    expect(lufs).toBeGreaterThan(-20.2);
    expect(lufs).toBeLessThan(-19.8);
  });

  it('gates silence and rejects too-short windows', () => {
    expect(integratedLoudness(stereo(SR))).toBe(-Infinity);
    expect(integratedLoudness(sineStereo(1000, 0.2, 0.5))).toBe(-Infinity);
  });

  it('true peak catches inter-sample overs', () => {
    // A sine at fs/4 sampled at 45°: every sample is 0.707·A but the true peak is A.
    const n = SR;
    const s = stereo(n);
    for (let i = 0; i < n; i++) {
      const v = Math.sin((Math.PI / 2) * i + Math.PI / 4);
      s.l[i] = v;
      s.r[i] = v;
    }
    expect(truePeakDb(s)).toBeGreaterThan(-0.5);
  });
});

describe('dynamics and fx', () => {
  it('the limiter keeps the true peak under its ceiling', () => {
    const s = sineStereo(3000, 1, 1.5);
    limit(s, -3);
    expect(truePeakDb(s)).toBeLessThanOrEqual(-2.9);
  });

  it('soft clip never exceeds 1 and is transparent below threshold', () => {
    const s = stereo(4);
    s.l.set([0.5, 2, -3, 0.95]);
    softClip(s, 0.8);
    expect(s.l[0]).toBeCloseTo(0.5, 6);
    for (const v of s.l) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('reverb returns a decaying tail from an impulse', () => {
    const send = stereo(3 * SR);
    send.l[0] = 1;
    send.r[0] = 1;
    const wet = reverb(send, { room: 0.8, damp: 0.4, predelay: 0.01, lowCut: 200 });
    const e = (a: number, b: number): number => {
      let s = 0;
      for (let i = a; i < b; i++) s += (wet.l[i] as number) ** 2;
      return s;
    };
    expect(e(0, SR / 2)).toBeGreaterThan(0);
    expect(e(2 * SR, 3 * SR)).toBeLessThan(e(0, SR / 2) / 10);
  });
});

describe('wav', () => {
  it('round-trips 24-bit stereo at 48 kHz', () => {
    const s = sineStereo(440, 0.05, 0.5);
    const bytes = encodeWav24(s);
    expect(bytes.length).toBe(44 + s.l.length * 6);
    const d = decodeWav(bytes);
    expect(d.sampleRate).toBe(48_000);
    expect(d.channels).toHaveLength(2);
    for (let i = 0; i < s.l.length; i++) {
      expect(Math.abs((d.channels[0]?.[i] as number) - (s.l[i] as number))).toBeLessThan(1e-6);
    }
  });
});
