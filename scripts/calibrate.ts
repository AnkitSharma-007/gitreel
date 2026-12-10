/**
 * Archetype calibration report (plan §3.3.5): computes every user fixture in
 * `fixtures/github/` as of the end of its year and prints the archetype per fixture
 * and the distribution.
 *
 * Fails (exit 1) when one archetype covers more than 35% of fixtures, or when an
 * archetype is reached by no fixture. Tune `src/config/archetypes.ts` and re-run.
 *
 * Usage: `pnpm calibrate [--dir <fixtures dir>]`
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { computeWrappedStats, scoreArchetypes, type ArchetypeSignals } from '../src/core/compute';
import { isUserOwner, type RawGraphQLEnvelope } from '../src/core/raw';
import { ARCHETYPE_IDS, type ArchetypeId, type WrappedStats } from '../src/core/types';

export const MAX_SHARE = 0.35;

export interface CalibrationRow {
  login: string;
  stats: WrappedStats;
}

export interface CalibrationReport {
  rows: CalibrationRow[];
  counts: Record<ArchetypeId, number>;
  maxShare: number;
  unreached: ArchetypeId[];
  ok: boolean;
}

/** Computes every user fixture in `dir` with `now` = Jan 1 of the following year. */
export function calibrate(dir: string): CalibrationReport {
  const rows: CalibrationRow[] = [];
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const env = JSON.parse(readFileSync(join(dir, file), 'utf8')) as RawGraphQLEnvelope;
    const owner = env.data?.owner;
    if (!env.data || !isUserOwner(owner)) continue;
    const year = Number(owner.contributionsCollection.startedAt.slice(0, 4));
    const now = new Date(Date.UTC(year + 1, 0, 1, 12));
    rows.push({ login: owner.login, stats: computeWrappedStats(env.data, { year, now }) });
  }

  const counts = Object.fromEntries(ARCHETYPE_IDS.map((id) => [id, 0])) as Record<
    ArchetypeId,
    number
  >;
  for (const r of rows) counts[r.stats.archetype.id] += 1;
  const maxShare = rows.length ? Math.max(...Object.values(counts)) / rows.length : 0;
  const unreached = ARCHETYPE_IDS.filter((id) => counts[id] === 0);
  return { rows, counts, maxShare, unreached, ok: maxShare <= MAX_SHARE && unreached.length === 0 };
}

const fmt = (n: number, d = 2) => n.toFixed(d);

export function formatReport(report: CalibrationReport): string {
  const lines: string[] = [];
  lines.push(
    'login                 archetype        score  runner-up        T       S    W     R     P     M    L  Ltop  PM    A',
  );
  for (const { login, stats } of report.rows) {
    const s = stats.archetype.signals as unknown as ArchetypeSignals;
    lines.push(
      [
        login.padEnd(21),
        stats.archetype.id.padEnd(16),
        fmt(stats.archetype.score).padStart(5),
        (stats.archetype.runnerUp ?? '-').padEnd(15),
        String(s.contributions).padStart(8),
        String(s.longestStreak).padStart(4),
        fmt(s.weekendShare).padStart(5),
        String(s.reviews).padStart(5),
        String(s.pullRequests).padStart(5),
        String(s.mergedPullRequests).padStart(5),
        String(s.distinctLanguages).padStart(3),
        fmt(s.topLanguageShare).padStart(5),
        fmt(s.peakMonthShare).padStart(5),
        fmt(s.activeDayRatio).padStart(5),
      ].join(' '),
    );
  }
  lines.push('');
  lines.push(`Distribution over ${report.rows.length} fixtures:`);
  for (const id of ARCHETYPE_IDS) {
    const n = report.counts[id];
    const pct = report.rows.length ? (100 * n) / report.rows.length : 0;
    lines.push(
      `  ${id.padEnd(16)} ${String(n).padStart(3)}  ${fmt(pct, 1).padStart(5)}%  ${'█'.repeat(n)}`,
    );
  }
  lines.push('');
  lines.push(`max share ${fmt(100 * report.maxShare, 1)}% (limit ${100 * MAX_SHARE}%)`);
  if (report.unreached.length) lines.push(`unreached: ${report.unreached.join(', ')}`);
  lines.push(report.ok ? 'calibrate OK' : 'calibrate FAILED');
  return lines.join('\n');
}

/** Per-candidate scores of one fixture, for debugging thresholds. */
export function candidateTable(stats: WrappedStats): string {
  return scoreArchetypes(stats.archetype.signals as unknown as ArchetypeSignals)
    .map((c) => `${c.id.padEnd(16)} ${c.qualifies ? 'Q' : ' '} ${fmt(c.score)}`)
    .join('\n');
}

function main(): void {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--dir');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = resolve((i >= 0 ? argv[i + 1] : undefined) ?? join(root, 'fixtures', 'github'));
  const report = calibrate(dir);
  console.log(formatReport(report));
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
