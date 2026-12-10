import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { computeWrappedStats } from '@/core/compute';
import { isUserOwner, type RawGraphQLEnvelope, type RawUserOwner } from '@/core/raw';
import { parseWrappedStats } from '@/core/schema';
import type { WrappedStats } from '@/core/types';

import { calibrate, candidateTable, formatReport } from '../../../scripts/calibrate';
import {
  fnv1a,
  generateFixtures,
  mulberry32,
  PERSONAS,
  serializeFixture,
} from '../../../scripts/gen-fixtures';

const dir = fileURLToPath(new URL('../../../fixtures/github/', import.meta.url));
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort();
const load = (login: string) =>
  JSON.parse(readFileSync(join(dir, `${login}.json`), 'utf8')) as RawGraphQLEnvelope;
const yearOf = (owner: RawUserOwner) => Number(owner.contributionsCollection.startedAt.slice(0, 4));

function statsOf(login: string): WrappedStats {
  const data = load(login).data!;
  const owner = data.owner as RawUserOwner;
  const year = yearOf(owner);
  return computeWrappedStats(data, { year, now: new Date(Date.UTC(year + 1, 0, 1, 12)) });
}

const SPEC_LOGINS = [
  'fixture-heavy',
  'fixture-weekend',
  'fixture-reviewer',
  'fixture-polyglot',
  'fixture-sprinter',
  'fixture-newbie',
  'fixture-zero',
  'fixture-private',
  'fixture-stress',
  'fixture-org',
  'fixture-missing',
  'fixture-flaky',
];

describe('fixture files', () => {
  it('include every §8.3 persona and at least 30 files', () => {
    const logins = files.map((f) => f.replace(/\.json$/, ''));
    expect(logins).toEqual(expect.arrayContaining(SPEC_LOGINS));
    expect(logins.length).toBeGreaterThanOrEqual(30);
  });

  it.each(files)('%s computes and parses cleanly (or maps to its error)', (file) => {
    const env = JSON.parse(readFileSync(join(dir, file), 'utf8')) as RawGraphQLEnvelope;
    const data = env.data!;
    if (!isUserOwner(data.owner)) {
      const code = data.owner == null ? 'NOT_FOUND' : 'IS_ORGANIZATION';
      expect(() => computeWrappedStats(data, { year: 2026, now: new Date() })).toThrow(
        expect.objectContaining({ code }),
      );
      return;
    }
    const year = yearOf(data.owner);
    for (const now of [new Date(Date.UTC(year, 5, 15)), new Date(Date.UTC(year + 1, 0, 2))]) {
      const stats = computeWrappedStats(data, { year, now });
      expect(() => parseWrappedStats(JSON.parse(JSON.stringify(stats)))).not.toThrow();
    }
  });

  it('match the seeded generator output byte for byte', () => {
    const year = yearOf(load('fixture-heavy').data!.owner as RawUserOwner);
    const generated = generateFixtures(year);
    for (const [login, env] of generated) {
      expect(readFileSync(join(dir, `${login}.json`), 'utf8'), login).toBe(serializeFixture(env));
    }
  });

  it('contain only synthetic identities', () => {
    for (const file of files) {
      const data = (JSON.parse(readFileSync(join(dir, file), 'utf8')) as RawGraphQLEnvelope).data!;
      if (!data.owner) continue;
      expect(data.owner.login.startsWith('fixture-')).toBe(true);
      if (!isUserOwner(data.owner)) continue;
      for (const r of data.owner.contributionsCollection.commitContributionsByRepository) {
        expect(r.repository.nameWithOwner.startsWith('fixture-')).toBe(true);
      }
    }
  });
});

describe('persona properties', () => {
  it('fixture-heavy: 3,000+ contributions, a long streak, many repos', () => {
    const s = statsOf('fixture-heavy');
    expect(s.totals.contributions).toBeGreaterThanOrEqual(3000);
    expect(s.streaks.longest.length).toBeGreaterThanOrEqual(90);
    expect(s.totals.reposContributedTo).toBeGreaterThanOrEqual(6);
  });

  it('fixture-weekend: weekend share near 0.48', () => {
    const s = statsOf('fixture-weekend');
    expect(s.rhythm.weekendShare).toBeGreaterThan(0.42);
    expect(s.rhythm.weekendShare).toBeLessThan(0.56);
    expect(s.archetype.id).toBe('weekend-warrior');
  });

  it('fixture-reviewer: 400 reviews / 40 PRs', () => {
    const s = statsOf('fixture-reviewer');
    expect(s.totals).toMatchObject({ reviews: 400, pullRequests: 40 });
    expect(s.archetype.id).toBe('reviewer');
  });

  it('fixture-polyglot: 7 languages ≥ 5%', () => {
    const s = statsOf('fixture-polyglot');
    expect(s.languages.distinctCount).toBe(7);
    expect(s.archetype.id).toBe('polyglot');
  });

  it('fixture-sprinter: ~45% of contributions in one month', () => {
    const s = statsOf('fixture-sprinter');
    expect(s.calendar.peakMonth!.share).toBeGreaterThan(0.4);
    expect(s.calendar.peakMonth!.share).toBeLessThan(0.52);
    expect(s.archetype.id).toBe('sprinter');
  });

  it('fixture-newbie: created in September with few contributions', () => {
    const s = statsOf('fixture-newbie');
    expect(s.profile.accountCreatedAt.slice(5, 7)).toBe('09');
    expect(s.periodStart.slice(5)).toBe(s.profile.accountCreatedAt.slice(5, 10));
    expect(s.totals.contributions).toBeLessThan(60);
    expect(s.flags.lowActivity).toBe(false);
  });

  it('fixture-zero and fixture-quiet take the low-activity path', () => {
    const zero = statsOf('fixture-zero');
    expect(zero.totals.contributions).toBe(0);
    expect(zero.flags).toMatchObject({ lowActivity: true, privateContribsLikelyHidden: true });
    const quiet = statsOf('fixture-quiet');
    expect(quiet.flags).toMatchObject({ lowActivity: true, privateContribsLikelyHidden: false });
    expect(quiet.archetype.id).toBe('quiet-builder');
  });

  it('fixture-private: low public activity, 600 restricted', () => {
    const s = statsOf('fixture-private');
    expect(s.totals.restricted).toBe(600);
    expect(s.flags.hasRestricted).toBe(true);
    expect(s.totals.commits + s.totals.pullRequests).toBeLessThan(s.totals.restricted / 2);
  });

  it('fixture-stress: 64-char CJK name, 7-digit totals, 10+ languages', () => {
    const s = statsOf('fixture-stress');
    expect([...s.profile.name!]).toHaveLength(64);
    expect(s.totals.contributions).toBeGreaterThanOrEqual(1_000_000);
    expect(s.totals.commits).toBeGreaterThanOrEqual(1_000_000 / 2);
    const owner = load('fixture-stress').data!.owner as RawUserOwner;
    const langs = new Set(
      owner.contributionsCollection.commitContributionsByRepository.flatMap(
        (r) => r.repository.languages?.edges?.map((e) => e.node.name) ?? [],
      ),
    );
    expect(langs.size).toBeGreaterThanOrEqual(10);
    expect(s.topRepo!.nameWithOwner.length).toBeGreaterThan(80);
  });

  it('fixture-forks, fixture-nolang and fixture-halfyear cover edge cases', () => {
    const forks = load('fixture-forks').data!.owner as RawUserOwner;
    expect(
      forks.contributionsCollection.commitContributionsByRepository.every(
        (r) => r.repository.isFork,
      ),
    ).toBe(true);
    expect(statsOf('fixture-nolang').languages.top).toEqual([]);
    const half = statsOf('fixture-halfyear');
    expect(half.calendar.months.slice(6).every((m) => m.total === 0)).toBe(true);
  });

  it('fixture-heavy filters its private repo under the public scope', () => {
    const owner = load('fixture-heavy').data!.owner as RawUserOwner;
    const priv = owner.contributionsCollection.commitContributionsByRepository.filter(
      (r) => r.repository.isPrivate,
    );
    expect(priv).toHaveLength(1);
    expect(statsOf('fixture-heavy').languages.top.map((l) => l.name)).not.toContain('HCL');
  });
});

describe('generator and calibration', () => {
  it('is deterministic per seed and differs across seeds', () => {
    expect(serializeFixture(generateFixtures(2027, 7).get('fixture-heavy')!)).toBe(
      serializeFixture(generateFixtures(2027, 7).get('fixture-heavy')!),
    );
    expect(serializeFixture(generateFixtures(2027, 7).get('fixture-heavy')!)).not.toBe(
      serializeFixture(generateFixtures(2027, 8).get('fixture-heavy')!),
    );
    const r = mulberry32(fnv1a('x'));
    const v = r();
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThan(1);
    expect(PERSONAS.length).toBeGreaterThanOrEqual(30);
  });

  it('generates a valid leap year', () => {
    const env = generateFixtures(2028).get('fixture-daily')!;
    const s = computeWrappedStats(env.data!, { year: 2028, now: new Date(Date.UTC(2029, 0, 1)) });
    expect(s.calendar.counts).toHaveLength(366);
    expect(() => parseWrappedStats(s)).not.toThrow();
  });

  it('keeps every archetype reachable and none above 35%', () => {
    const report = calibrate(dir);
    expect(report.unreached).toEqual([]);
    expect(report.maxShare).toBeLessThanOrEqual(0.35);
    expect(report.ok).toBe(true);
    expect(formatReport(report)).toContain('calibrate OK');
    expect(candidateTable(report.rows[0]!.stats)).toContain('streak-machine');
  });
});
