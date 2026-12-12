/**
 * P07 acceptance checks for the encoded soundtrack (needs ffmpeg + ffprobe):
 * - ffprobe: AAC-LC (mp4a.40.2), 48000 Hz, 2 channels, duration within ±10 ms;
 * - ffmpeg ebur128: integrated −14 ±1 LUFS, true peak ≤ −1 dBTP;
 * - size ≤ 600 KB;
 * - onsets: a transient within ±23 ms of the drop and the hit, measured on the decoded
 *   .m4a (what ships), not just the WAV;
 * - determinism: two separate `compose.ts` runs with the release seed give WAVs with the
 *   same SHA-256 (skip with --no-determinism).
 *
 *   node scripts/music/check.ts [--file <path.m4a>:<35|16> ...] [--seed <n>] [--no-determinism]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { songCues } from './arrangement.ts';
import { RELEASE_SEED, VARIANTS } from './compose.ts';
import { checkOnset, onsetCurve } from './onset.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MAX_BYTES = 600 * 1024;

interface Line {
  name: string;
  ok: boolean;
  detail: string;
}

function run(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1 << 28,
  });
}

function ebur128(file: string): { i: number; tp: number } {
  // ffmpeg writes the filter report to stderr.
  const res = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-nostdin',
      '-i',
      file,
      '-af',
      'ebur128=peak=true',
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf8', maxBuffer: 1 << 28 },
  );
  if (res.status !== 0) throw new Error(`ffmpeg ebur128 failed for ${file}: ${res.stderr}`);
  const summary = res.stderr.slice(res.stderr.lastIndexOf('Summary:'));
  const i = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]);
  const tp = Number(/Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(summary)?.[1]);
  return { i, tp };
}

function decodeF32(file: string): Float32Array[] {
  const buf = execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-i',
      file,
      '-f',
      'f32le',
      '-ac',
      '2',
      '-ar',
      '48000',
      '-',
    ],
    { maxBuffer: 1 << 28 },
  );
  const all = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  const n = all.length / 2;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    l[i] = all[2 * i] as number;
    r[i] = all[2 * i + 1] as number;
  }
  return [l, r];
}

export function checkFile(file: string, len: '35' | '16'): Line[] {
  const lines: Line[] = [];
  const seconds = Number(len);
  const probe = JSON.parse(
    run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]),
  ) as { streams: Record<string, unknown>[]; format: { duration: string } };
  const a = probe.streams.find((s) => s.codec_type === 'audio') ?? {};
  const fmtOk =
    a.codec_name === 'aac' && a.profile === 'LC' && a.sample_rate === '48000' && a.channels === 2;
  lines.push({
    name: 'format',
    ok: fmtOk && probe.streams.length === 1,
    detail: `${a.codec_name}/${a.profile} (mp4a.40.2), ${a.sample_rate} Hz, ${a.channels} ch, ${probe.streams.length} stream(s)`,
  });
  const dur = Number(probe.format.duration);
  lines.push({
    name: 'duration',
    ok: Math.abs(dur - seconds) <= 0.01,
    detail: `${dur.toFixed(3)} s (want ${seconds}.000 ± 0.010)`,
  });
  const { i, tp } = ebur128(file);
  lines.push({ name: 'loudness', ok: Math.abs(i + 14) <= 1, detail: `${i} LUFS (want −14 ± 1)` });
  lines.push({ name: 'true peak', ok: tp <= -1, detail: `${tp} dBTP (want ≤ −1)` });
  const bytes = statSync(file).size;
  lines.push({
    name: 'size',
    ok: bytes <= MAX_BYTES,
    detail: `${(bytes / 1024).toFixed(1)} KB (≤ 600 KB)`,
  });
  const cues = songCues(VARIANTS[len]);
  const curve = onsetCurve(decodeF32(file), 48_000);
  for (const [name, cue] of [
    ['drop', cues.drop],
    ['hit', cues.hit],
  ] as const) {
    const o = checkOnset(curve, cue);
    lines.push({
      name: `onset ${name}`,
      ok: o.ok,
      detail: `cue ${cue.toFixed(3)} s → ${o.at.toFixed(4)} s (${o.errorMs} ms, +${o.riseDb} dB; want ≤ 23 ms)`,
    });
  }
  return lines;
}

export function checkDeterminism(len: '35' | '16', seed: number): Line {
  const dir = mkdtempSync(join(tmpdir(), 'gitreel-music-'));
  try {
    const script = join(ROOT, 'scripts/music/compose.ts');
    const hashes = ['a', 'b'].map((tag) => {
      const out = join(dir, `${tag}.wav`);
      run(process.execPath, [
        script,
        '--variant',
        len,
        '--seed',
        String(seed),
        '--out',
        out,
        '--quiet',
      ]);
      return createHash('sha256').update(readFileSync(out)).digest('hex');
    });
    return {
      name: `determinism ${len}s`,
      ok: hashes[0] === hashes[1],
      detail: `seed ${seed}: ${hashes[0]?.slice(0, 16)}… vs ${hashes[1]?.slice(0, 16)}…`,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main(argv: readonly string[]): number {
  const files: [string, '35' | '16'][] = [];
  let seed = RELEASE_SEED;
  let determinism = true;
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k];
    const v = argv[k + 1];
    if (a === '--file' && v) {
      const m = /^(.*):(35|16)$/.exec(v);
      if (!m) throw new Error(`--file wants <path>:<35|16>, got ${v}`);
      files.push([resolve(m[1] as string), m[2] as '35' | '16']);
      k++;
    } else if (a === '--seed' && v && /^\d+$/.test(v)) {
      seed = Number(v);
      k++;
    } else if (a === '--no-determinism') determinism = false;
    else throw new Error(`unknown argument ${a}`);
  }
  if (files.length === 0) {
    files.push(
      [join(ROOT, 'public/audio/music-35s.m4a'), '35'],
      [join(ROOT, 'public/audio/music-16s.m4a'), '16'],
    );
  }
  let failed = 0;
  for (const [file, len] of files) {
    console.log(file);
    for (const l of checkFile(file, len)) {
      if (!l.ok) failed++;
      console.log(`  ${l.ok ? '✓' : '✗'} ${l.name.padEnd(12)} ${l.detail}`);
    }
  }
  if (determinism) {
    console.log('compose.ts');
    for (const len of ['35', '16'] as const) {
      const l = checkDeterminism(len, seed);
      if (!l.ok) failed++;
      console.log(`  ${l.ok ? '✓' : '✗'} ${l.name.padEnd(12)} ${l.detail}`);
    }
  }
  console.log(failed === 0 ? 'music:check OK' : `music:check FAILED (${failed})`);
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
