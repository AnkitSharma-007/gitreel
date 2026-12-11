/**
 * `pnpm lottie:build`: generate every Lottie asset into `public/lottie/`
 * (+ `manifest.json`) and the style board `design/style-board.html`.
 *
 * Deterministic: same source → byte-identical files. Every asset is audited
 * (size, raster, expressions, text) and the build fails on any issue.
 *
 * Usage:
 *   pnpm lottie:build            write files
 *   pnpm lottie:build --check    exit 1 if any generated file is missing or stale
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { auditLottie } from './audit';
import { buildBoard } from './board';
import { buildAll, manifest } from './catalog';

export const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const OUT_DIR = join(ROOT, 'public', 'lottie');
export const BOARD_FILE = join(ROOT, 'design', 'style-board.html');

/** Generated files that are not Lottie animations but live next to them. */
const KEEP = new Set(['LICENSE.txt']);

export interface Output {
  path: string;
  content: string;
}

export function generate(): { outputs: Output[]; summary: string[] } {
  const built = buildAll();
  const problems: string[] = [];
  for (const b of built)
    for (const issue of auditLottie(b.text)) problems.push(`${b.entry.file}: ${issue}`);
  if (problems.length) throw new Error(`Lottie audit failed:\n  ${problems.join('\n  ')}`);
  const outputs: Output[] = built.map((b) => ({
    path: join(OUT_DIR, b.entry.file),
    content: b.text,
  }));
  outputs.push({ path: join(OUT_DIR, 'manifest.json'), content: manifest(built) });
  outputs.push({ path: BOARD_FILE, content: buildBoard(built, ROOT) });
  const summary = built.map(
    (b) =>
      `${b.entry.file.padEnd(34)} ${(b.bytes / 1024).toFixed(1).padStart(5)} KB  ${String(b.entry.frames).padStart(3)} fr`,
  );
  return { outputs, summary };
}

function staleFiles(outputs: readonly Output[]): string[] {
  const expected = new Set(outputs.map((o) => o.path));
  const stale = outputs
    .filter((o) => !existsSync(o.path) || readFileSync(o.path, 'utf8') !== o.content)
    .map((o) => o.path);
  if (existsSync(OUT_DIR)) {
    for (const f of readdirSync(OUT_DIR)) {
      const p = join(OUT_DIR, f);
      if (!KEEP.has(f) && !expected.has(p)) stale.push(p);
    }
  }
  return stale;
}

function main(argv: string[]): number {
  const { outputs, summary } = generate();
  if (argv.includes('--check')) {
    const stale = staleFiles(outputs);
    if (stale.length) {
      console.error(
        `Stale generated files (run pnpm lottie:build):\n  ${stale.map((p) => relative(ROOT, p)).join('\n  ')}`,
      );
      return 1;
    }
    console.log(`lottie:build --check OK (${outputs.length} files up to date)`);
    return 0;
  }
  mkdirSync(OUT_DIR, { recursive: true });
  const expected = new Set(outputs.map((o) => o.path));
  for (const f of readdirSync(OUT_DIR)) {
    const p = join(OUT_DIR, f);
    if (!KEEP.has(f) && !expected.has(p)) rmSync(p);
  }
  for (const o of outputs) {
    mkdirSync(resolve(o.path, '..'), { recursive: true });
    writeFileSync(o.path, o.content);
  }
  console.log(summary.join('\n'));
  const total = outputs.reduce((s, o) => s + Buffer.byteLength(o.content), 0);
  console.log(
    `\nwrote ${outputs.length} files (${(total / 1024).toFixed(0)} KB incl. the style board)`,
  );
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)));
