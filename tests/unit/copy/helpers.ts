import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeWrappedStats } from '@/core/compute';
import type { CopyOptions } from '@/core/copy';
import { isUserOwner, type RawGraphQLEnvelope } from '@/core/raw';
import type { WrappedStats } from '@/core/types';

const dir = fileURLToPath(new URL('../../../fixtures/github/', import.meta.url));

export interface FixtureCase {
  login: string;
  /** `complete` = computed on Jan 1 of the next year; `mid` = computed mid-year. */
  when: 'complete' | 'mid';
  stats: WrappedStats;
}

function load(file: string): RawGraphQLEnvelope {
  return JSON.parse(readFileSync(join(dir, file), 'utf8')) as RawGraphQLEnvelope;
}

/** Every computable (User) fixture, at year end and mid-year. */
export function fixtureCases(): FixtureCase[] {
  const out: FixtureCase[] = [];
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const data = load(file).data!;
    if (!isUserOwner(data.owner)) continue;
    const year = Number(data.owner.contributionsCollection.startedAt.slice(0, 4));
    const login = file.replace(/\.json$/, '');
    out.push({
      login,
      when: 'complete',
      stats: computeWrappedStats(data, { year, now: new Date(Date.UTC(year + 1, 0, 1, 12)) }),
    });
    out.push({
      login,
      when: 'mid',
      stats: computeWrappedStats(data, { year, now: new Date(Date.UTC(year, 8, 30, 12)) }),
    });
  }
  return out;
}

export function fixtureStats(login: string, when: FixtureCase['when'] = 'complete'): WrappedStats {
  const c = fixtureCases().find((x) => x.login === login && x.when === when);
  if (!c) throw new Error(`no fixture ${login}`);
  return c.stats;
}

export function optsFor(stats: WrappedStats, extra: Partial<CopyOptions> = {}): CopyOptions {
  return {
    year: stats.year,
    siteHost: 'gitreel.vercel.app',
    appName: 'GitReel',
    overflow: 'throw',
    ...extra,
  };
}

/** A realistic worst-case site host (Vercel branch preview). */
export const LONG_HOST = 'gitreel-git-feature-branch-x.vercel.app';

export function clone<T>(v: T): T {
  return structuredClone(v);
}

/** Worst-case lengths everywhere: 39-char login, 255-char name, 7-digit numbers, long names. */
export function adversarial(base: WrappedStats): WrappedStats {
  const s = clone(base);
  const big = 9_999_999;
  s.profile.login = 'a'.repeat(19) + '-' + 'b'.repeat(19);
  s.profile.name = 'W'.repeat(255);
  Object.assign(s.totals, {
    contributions: big,
    commits: big,
    pullRequests: big,
    mergedPullRequests: big,
    reviews: big,
    issues: big,
    activeDays: 366,
    elapsedDays: 366,
  });
  s.streaks.longest = { length: big, start: s.periodStart, end: s.periodEnd };
  s.streaks.current = { length: big, start: s.periodStart, end: s.periodEnd };
  s.calendar.peakDay = { date: `${s.year}-09-30`, count: big };
  s.calendar.peakMonth = { month: 8, total: big, share: 0.99 };
  s.languages.top = [
    { name: 'Microsoft Developer Studio Project', color: '#123456', share: 0.4 },
    { name: 'Common Workflow Language Extended', color: '#123456', share: 0.3 },
  ];
  s.languages.distinctCount = 12;
  s.topRepo = {
    nameWithOwner: `${s.profile.login}/${'r'.repeat(100)}`,
    url: 'https://github.com/x/y',
    stars: big,
    commits: big,
    primaryLanguage: null,
  };
  s.archetype.signals = Object.fromEntries(Object.keys(s.archetype.signals).map((k) => [k, big]));
  return s;
}
