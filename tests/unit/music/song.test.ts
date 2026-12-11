import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { songCues } from '../../../scripts/music/arrangement.ts';
import { checkOnset, onsetCurve } from '../../../scripts/music/onset.ts';
import { MASTER, renderSong, type Song } from '../../../scripts/music/song.ts';
import { rms, SR } from '../../../scripts/music/synth/core.ts';
import { decodeWav, encodeWav24 } from '../../../scripts/music/synth/wav.ts';

const sha = (s: Song): string => createHash('sha256').update(encodeWav24(s.mix)).digest('hex');

describe.each([
  ['full', 28],
  ['low-activity', 16],
] as const)('renderSong(%s)', (variant, seconds) => {
  let song: Song;
  beforeAll(() => {
    song = renderSong({ variant, seed: 1 });
  });

  it('is exactly the timeline duration', () => {
    expect(song.mix.l.length).toBe(seconds * SR);
    expect(song.mix.r.length).toBe(seconds * SR);
  });

  it('carries a transient on the drop and the hit (≤ 23 ms)', () => {
    const cues = songCues(variant);
    const c = onsetCurve([song.mix.l, song.mix.r], SR);
    for (const cue of [cues.drop, cues.hit]) {
      const o = checkOnset(c, cue);
      expect(o.ok, JSON.stringify(o)).toBe(true);
    }
  });

  it('is mastered near −14 LUFS under the true-peak ceiling, without clipping', () => {
    expect(Math.abs(song.stats.lufs - MASTER.lufs)).toBeLessThan(0.3);
    expect(song.stats.truePeakDbtp).toBeLessThanOrEqual(MASTER.ceilingDbtp + 0.1);
    expect(song.stats.samplePeak).toBeLessThan(1);
    // The limiter only shaves peaks: drums are never squashed into clipping.
    expect(song.stats.limiterMaxReductionDb).toBeLessThan(4);
  });

  it('starts from silence and ends on a natural tail (no abrupt cut)', () => {
    const n = song.mix.l.length;
    expect(song.mix.l[0]).toBe(0);
    expect(song.mix.l[n - 1]).toBe(0);
    expect(song.mix.r[n - 1]).toBe(0);
    const tail = rms(song.mix, n - Math.round(0.05 * SR), n);
    const body = rms(song.mix, Math.round((seconds - 2.5) * SR), Math.round((seconds - 2) * SR));
    expect(tail).toBeLessThan(body / 30);
    expect(body).toBeGreaterThan(0.01);
  });
});

describe('determinism', () => {
  it('same seed → bit-identical WAV; different seed → different music', () => {
    const a = renderSong({ variant: 'low-activity', seed: 2 });
    const b = renderSong({ variant: 'low-activity', seed: 2 });
    const c = renderSong({ variant: 'low-activity', seed: 3 });
    expect(sha(a)).toBe(sha(b));
    expect(sha(a)).not.toBe(sha(c));
    expect(a.stats.style).not.toBe(c.stats.style);
  });
});

describe('compose.ts runs with plain node (no build step, no dependencies)', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'gitreel-compose-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('writes a 48 kHz 24-bit stereo WAV of exactly 16.000 s', () => {
    const out = join(dir, 'x.wav');
    execFileSync(process.execPath, [
      join(root, 'scripts/music/compose.ts'),
      '--variant',
      '16',
      '--seed',
      '1',
      '--out',
      out,
      '--quiet',
    ]);
    const bytes = new Uint8Array(readFileSync(out));
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48_000);
    expect(view.getUint16(34, true)).toBe(24);
    const d = decodeWav(bytes);
    expect(d.channels[0]?.length).toBe(16 * SR);
    // Same bytes as the in-process render.
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      sha(renderSong({ variant: 'low-activity', seed: 1 })),
    );
  });

  it('rejects bad arguments', () => {
    expect(() =>
      execFileSync(process.execPath, [join(root, 'scripts/music/compose.ts'), '--seed', '0'], {
        stdio: 'pipe',
      }),
    ).toThrow();
  });
});
