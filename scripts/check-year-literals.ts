/**
 * CI guard (plan §3.5): no hardcoded 4-digit years (2020–2099) in src/** or app/**,
 * except `TARGET_YEAR` in src/config/app.ts. There is deliberately no allow-list
 * comment: derive years from `TARGET_YEAR` / `src/config/year.ts`, or write numbers
 * that happen to match (e.g. 2048) differently, like `2 ** 11` or `2_048`.
 *
 * Usage: `pnpm check:years` (exits 1 and lists every hit).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const YEAR_LITERAL = /\b20[2-9]\d\b/g;
export const SCAN_DIRS = ['src', 'app'] as const;
/** Repo-relative, POSIX separators. */
export const ALLOWED_FILES = new Set(['src/config/app.ts']);

const SKIP_DIRS = new Set(['node_modules', '.next', '.git']);
const BINARY_EXT = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp3|mp4|m4a|wav|lottie|wasm)$/i;

export interface YearHit {
  file: string;
  line: number;
  column: number;
  match: string;
  text: string;
}

export function findYearLiterals(source: string, file: string): YearHit[] {
  const hits: YearHit[] = [];
  source.split(/\r?\n/).forEach((text, i) => {
    for (const m of text.matchAll(YEAR_LITERAL)) {
      hits.push({ file, line: i + 1, column: (m.index ?? 0) + 1, match: m[0], text: text.trim() });
    }
  });
  return hits;
}

function* walk(dir: string): Generator<string> {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (!BINARY_EXT.test(name)) yield full;
  }
}

export function scanRepo(root: string): YearHit[] {
  const hits: YearHit[] = [];
  for (const d of SCAN_DIRS) {
    for (const full of walk(join(root, d))) {
      const rel = relative(root, full).split(sep).join('/');
      if (ALLOWED_FILES.has(rel)) continue;
      hits.push(...findYearLiterals(readFileSync(full, 'utf8'), rel));
    }
  }
  return hits;
}

function main(): void {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const hits = scanRepo(root);
  if (hits.length === 0) {
    console.log(
      `check:years OK: no year literals in ${SCAN_DIRS.join('/, ')}/ outside src/config/app.ts`,
    );
    return;
  }
  console.error(
    `check:years FAILED: ${hits.length} hardcoded year literal(s). Use TARGET_YEAR instead.\n`,
  );
  for (const h of hits) console.error(`  ${h.file}:${h.line}:${h.column}  ${h.match}    ${h.text}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
