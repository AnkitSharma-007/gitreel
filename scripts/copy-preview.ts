/**
 * Prints every copy variant for a few fixtures in both tones, for human review of the
 * Clean/Roast writing (P06 human check).
 *
 * Usage:
 *   pnpm copy:preview                       # 5 default fixtures, year complete
 *   pnpm copy:preview --mid                 # computed on Sep 30 ("so far" labels)
 *   pnpm copy:preview --fixtures a,b        # other fixtures (names without "fixture-")
 *   pnpm copy:preview --tone roast          # one tone only
 *
 * `▶` marks the variant `resolveCopy` picks for that user; `·` the alternatives.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { APP_NAME } from '../src/config/app';
import { computeWrappedStats } from '../src/core/compute';
import {
  buildCaption,
  type CopyOptions,
  enumerateCopy,
  SLOT_BUDGETS,
  textLength,
} from '../src/core/copy';
import { isUserOwner, type RawGraphQLEnvelope } from '../src/core/raw';
import type { Tone, WrappedStats } from '../src/core/types';

export const DEFAULT_FIXTURES = ['heavy', 'weekend', 'polyglot', 'zero', 'stress'] as const;

const FIXTURE_DIR = fileURLToPath(new URL('../fixtures/github/', import.meta.url));

export function loadStats(name: string, mid: boolean, dir = FIXTURE_DIR): WrappedStats {
  const login = name.startsWith('fixture-') ? name : `fixture-${name}`;
  const env = JSON.parse(readFileSync(join(dir, `${login}.json`), 'utf8')) as RawGraphQLEnvelope;
  const data = env.data;
  if (!data || !isUserOwner(data.owner)) throw new Error(`${login} is not a user fixture`);
  const year = Number(data.owner.contributionsCollection.startedAt.slice(0, 4));
  const now = mid ? new Date(Date.UTC(year, 8, 30, 12)) : new Date(Date.UTC(year + 1, 0, 1, 12));
  return computeWrappedStats(data, { year, now });
}

export function preview(stats: WrappedStats, tones: readonly Tone[]): string {
  const opts: CopyOptions = {
    year: stats.year,
    siteHost: 'gitreel.vercel.app',
    appName: APP_NAME,
    overflow: 'throw',
  };
  const lines: string[] = [];
  const t = stats.totals;
  lines.push(
    '═'.repeat(78),
    `@${stats.profile.login} · ${stats.archetype.id}${stats.flags.lowActivity ? ' · LOW ACTIVITY (always Clean)' : ''}`,
    `  ${t.contributions} contributions · streak ${stats.streaks.longest.length} · weekend ${Math.round(stats.rhythm.weekendShare * 100)}% · ` +
      `${stats.languages.top.map((l) => l.name).join('/') || 'no languages'} · reviews ${t.reviews} · merged ${t.mergedPullRequests}`,
  );
  for (const tone of tones) {
    lines.push('', `── ${tone.toUpperCase()} ${'─'.repeat(70 - tone.length)}`);
    let scene = '';
    for (const r of enumerateCopy(stats, tone, opts)) {
      if (r.sceneId !== scene) {
        scene = r.sceneId;
        lines.push(`  [${scene}]`);
      }
      const budget = (SLOT_BUDGETS[r.sceneId] as Record<string, number>)[r.slot];
      const mark = r.of > 1 ? (r.chosen ? '▶' : '·') : ' ';
      lines.push(`   ${mark} ${r.slot.padEnd(14)} ${r.text}  (${textLength(r.text)}/${budget})`);
    }
    const caption = buildCaption({ ...opts, stats, tone });
    lines.push(`  [caption] ${caption}  (${textLength(caption)}/280)`);
  }
  return lines.join('\n');
}

function main(argv: string[]): void {
  const arg = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const mid = argv.includes('--mid');
  const names = arg('--fixtures')?.split(',').filter(Boolean) ?? [...DEFAULT_FIXTURES];
  const toneArg = arg('--tone');
  const tones: Tone[] = toneArg === 'clean' || toneArg === 'roast' ? [toneArg] : ['clean', 'roast'];
  for (const name of names) console.log(preview(loadStats(name, mid), tones));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
