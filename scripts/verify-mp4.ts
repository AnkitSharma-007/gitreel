/**
 * `pnpm verify:mp4 <file> --expect 9:16|16:9 --duration 28|16 [--audio] [--json]`
 *
 * Checks an exported MP4 against the export spec (plan §2.3): ftyp → moov → mdat
 * (fast start), avc1 + dimensions, frame count and duration (±0.05 s), a keyframe every
 * 60 frames, a BT.709 `colr` box, and the AAC track (`mp4a.40.2`, 48 kHz stereo) when
 * `--audio` is given (no audio track otherwise). Exit code 0 = pass.
 */
import { readFileSync } from 'node:fs';
import type { Ratio } from '../src/core/types';
import { verifyMp4 } from '../src/video/mp4-inspect';

function usage(msg?: string): never {
  if (msg) console.error(`verify:mp4: ${msg}`);
  console.error(
    'usage: pnpm verify:mp4 <file.mp4> --expect 9:16|16:9 --duration 28|16 [--audio] [--json]',
  );
  process.exit(2);
}

function parseArgs(argv: string[]) {
  let file: string | undefined;
  let ratio: Ratio | undefined;
  let duration: number | undefined;
  let audio = false;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--expect') {
      const v = argv[++i];
      if (v !== '9:16' && v !== '16:9') usage(`--expect must be 9:16 or 16:9, got ${v}`);
      ratio = v;
    } else if (a === '--duration') {
      const v = Number(argv[++i]);
      if (!Number.isFinite(v) || v <= 0) usage('--duration must be a positive number of seconds');
      duration = v;
    } else if (a === '--audio') audio = true;
    else if (a === '--json') json = true;
    else if (a === '--') continue;
    else if (a.startsWith('--')) usage(`unknown option ${a}`);
    else file = a;
  }
  if (!file) usage('missing file');
  if (!ratio) usage('missing --expect');
  if (!duration) usage('missing --duration');
  return { file, ratio, duration, audio, json };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const bytes = new Uint8Array(readFileSync(args.file));
  const verdict = await verifyMp4(bytes, {
    ratio: args.ratio,
    duration: args.duration,
    audio: args.audio,
  });
  if (args.json) {
    console.log(JSON.stringify(verdict, null, 2));
  } else {
    const mb = (verdict.info.bytes / 1048576).toFixed(2);
    console.log(`${args.file} (${mb} MB)`);
    for (const c of verdict.checks) console.log(`  ${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`);
    console.log(verdict.ok ? 'PASS' : 'FAIL');
  }
  process.exit(verdict.ok ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(`verify:mp4: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(2);
});
