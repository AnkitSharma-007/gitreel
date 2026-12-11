/**
 * GitReel soundtrack composer: renders the original 120 BPM track as a deterministic
 * 48 kHz / 24-bit stereo WAV. Plain TypeScript with erasable syntax and no npm
 * dependencies, so plain Node 24 runs it:
 *
 *   node scripts/music/compose.ts                      # both variants, release seed
 *   node scripts/music/compose.ts --variant 28 --seed 2
 *   node scripts/music/compose.ts --variant 16 --out /tmp/x.wav
 *
 * Output defaults to `design/music/preview/music-<28|16>s.wav` for the release seed and
 * `music-<28|16>s-seed<n>.wav` otherwise (WAVs are git-ignored). Encode with
 * `scripts/encode-audio.sh`. Released under CC0-1.0 (see public/audio/LICENSE.txt).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { TimelineVariant } from '../../src/render/timeline.ts';
import { songCues } from './arrangement.ts';
import { checkOnset, onsetCurve } from './onset.ts';
import { renderSong } from './song.ts';
import { SR } from './synth/core.ts';
import { encodeWav24 } from './synth/wav.ts';

/** The seed of the shipped track (`public/audio/music-*.m4a`). Changed only on owner approval. */
export const RELEASE_SEED = 1;

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const PREVIEW_DIR = join(ROOT, 'design/music/preview');

export const VARIANTS: Record<'28' | '16', TimelineVariant> = {
  '28': 'full',
  '16': 'low-activity',
};

export function defaultWavName(len: '28' | '16', seed: number): string {
  return seed === RELEASE_SEED ? `music-${len}s.wav` : `music-${len}s-seed${seed}.wav`;
}

export interface ComposeResult {
  path: string;
  sha256: string;
  bytes: number;
}

/** Renders one variant and writes the WAV. */
export function compose(len: '28' | '16', seed: number, out: string, log = true): ComposeResult {
  const variant = VARIANTS[len];
  const t0 = performance.now();
  const song = renderSong({ variant, seed });
  const wav = encodeWav24(song.mix);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, wav);
  const sha256 = createHash('sha256').update(wav).digest('hex');
  if (log) {
    const cues = songCues(variant);
    const curve = onsetCurve([song.mix.l, song.mix.r], SR);
    const onsets = [checkOnset(curve, cues.drop), checkOnset(curve, cues.hit)];
    const ms = Math.round(performance.now() - t0);
    console.log(`${out}`);
    console.log(
      `  ${len} s · seed ${seed} · ${song.stats.style} (${song.stats.key}) · ${song.stats.lufs} LUFS · ` +
        `${song.stats.truePeakDbtp} dBTP · limiter ≤ ${song.stats.limiterMaxReductionDb} dB · ${ms} ms`,
    );
    for (const o of onsets) {
      console.log(
        `  onset @ ${o.cue}s → ${o.at}s (${o.errorMs} ms, +${o.riseDb} dB) ${o.ok ? 'OK' : 'FAIL'}`,
      );
    }
    console.log(`  sha256 ${sha256}`);
  }
  return { path: out, sha256, bytes: wav.length };
}

function parseArgs(argv: readonly string[]): {
  lens: ('28' | '16')[];
  seed: number;
  out?: string;
  quiet: boolean;
} {
  let lens: ('28' | '16')[] = ['28', '16'];
  let seed = RELEASE_SEED;
  let out: string | undefined;
  let quiet = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === '--variant' && (v === '28' || v === '16')) {
      lens = [v];
      i++;
    } else if (a === '--seed' && v !== undefined && /^\d+$/.test(v) && Number(v) >= 1) {
      seed = Number(v);
      i++;
    } else if (a === '--out' && v !== undefined) {
      out = resolve(v);
      i++;
    } else if (a === '--quiet') {
      quiet = true;
    } else {
      throw new Error(
        `usage: compose.ts [--variant 28|16] [--seed <n ≥ 1>] [--out file.wav] [--quiet] (bad arg: ${a})`,
      );
    }
  }
  if (out && lens.length > 1) throw new Error('--out needs a single --variant');
  return out === undefined ? { lens, seed, quiet } : { lens, seed, out, quiet };
}

function main(argv: readonly string[]): void {
  const { lens, seed, out, quiet } = parseArgs(argv);
  for (const len of lens)
    compose(len, seed, out ?? join(PREVIEW_DIR, defaultWavName(len, seed)), !quiet);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
