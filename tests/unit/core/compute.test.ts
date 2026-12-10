import { describe, expect, it } from 'vitest';

import { withYear } from '@/config/year';
import { computeWrappedStats } from '@/core/compute';
import { computeLevels, nearestRank } from '@/core/compute/calendar';
import { clampMergedPullRequests, computeTopRepo } from '@/core/compute/impact';
import {
  computeLanguages,
  contrastRatio,
  FALLBACK_LANGUAGE_COLOR,
  labelToneOn,
  languageColor,
  relativeLuminance,
  repoLanguageShares,
} from '@/core/compute/languages';
import { computeRhythm } from '@/core/compute/rhythm';
import { WrappedError } from '@/core/errors';
import { parseWrappedStats } from '@/core/schema';

import { datesWhere, endOfYear, makeRaw, repo } from './helpers';

const Y = 2026;
const done = endOfYear(Y);
const compute = (spec: Parameters<typeof makeRaw>[0], now = done) =>
  computeWrappedStats(makeRaw(spec), { year: spec.year, now });

describe('computeWrappedStats: shape', () => {
  it('produces schema-valid stats with profile and period fields', () => {
    const s = compute({ year: Y, days: { '2026-03-04': 3 }, name: '  ' });
    expect(() => parseWrappedStats(s)).not.toThrow();
    expect(s).toMatchObject({
      schemaVersion: 1,
      year: Y,
      generatedAt: done.toISOString(),
      periodStart: '2026-01-01',
      periodEnd: '2026-12-31',
      isYearComplete: true,
      dataScope: 'public',
      profile: { login: 'Octo-Test', name: null, profileUrl: 'https://github.com/Octo-Test' },
    });
    expect(s.calendar.counts).toHaveLength(365);
    expect(s.calendar.levels).toHaveLength(365);
    expect(s.calendar.months).toHaveLength(12);
  });

  it('rejects null owners and organizations', () => {
    const raw = makeRaw({ year: Y });
    expect(() => computeWrappedStats({ ...raw, owner: null }, { year: Y, now: done })).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
    const org = { ...raw, owner: { __typename: 'Organization' as const, login: 'acme' } };
    const err = (() => {
      try {
        computeWrappedStats(org, { year: Y, now: done });
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(WrappedError);
    expect((err as WrappedError).code).toBe('IS_ORGANIZATION');
  });

  it('copies totals, clamps negatives and tolerates a missing mergedPRs', () => {
    const raw = makeRaw({
      year: Y,
      days: { '2026-02-02': 20 },
      collection: {
        totalPullRequestContributions: 4,
        totalPullRequestReviewContributions: 7,
        totalIssueContributions: -3,
        totalRepositoryContributions: 2,
        restrictedContributionsCount: 5,
        hasAnyRestrictedContributions: true,
      },
    });
    const s = computeWrappedStats(
      { ...raw, mergedPRs: undefined as unknown as { issueCount: number } },
      { year: Y, now: done },
    );
    expect(s.totals).toMatchObject({
      contributions: 20,
      commits: 20,
      pullRequests: 4,
      mergedPullRequests: 0,
      reviews: 7,
      issues: 0,
      reposCreated: 2,
      restricted: 5,
      activeDays: 1,
      elapsedDays: 365,
    });
    expect(s.flags).toEqual({
      lowActivity: false,
      hasRestricted: true,
      privateContribsLikelyHidden: false,
    });
  });
});

describe('empty year', () => {
  it('takes the low-activity path with null peaks and empty streaks', () => {
    const s = compute({ year: Y });
    expect(s.totals.contributions).toBe(0);
    expect(s.totals.activeDays).toBe(0);
    expect(s.calendar.peakMonth).toBeNull();
    expect(s.calendar.peakDay).toBeNull();
    expect(s.calendar.levels.every((l) => l === 0)).toBe(true);
    expect(s.streaks.longest).toEqual({ length: 0, start: null, end: null });
    expect(s.streaks.current).toEqual({ length: 0, start: null, end: null });
    expect(s.rhythm).toEqual({
      byWeekday: [0, 0, 0, 0, 0, 0, 0],
      weekdayTotal: 0,
      weekendTotal: 0,
      weekendShare: 0,
      busiestWeekday: 1,
    });
    expect(s.languages).toEqual({ top: [], otherShare: 0, distinctCount: 0 });
    expect(s.topRepo).toBeNull();
    expect(s.archetype).toMatchObject({ id: 'quiet-builder', score: 1, runnerUp: null });
    expect(s.flags).toEqual({
      lowActivity: true,
      hasRestricted: false,
      privateContribsLikelyHidden: true,
    });
    expect(() => parseWrappedStats(s)).not.toThrow();
  });
});

describe('streaks', () => {
  it('handles a single-day streak', () => {
    const s = compute({ year: Y, days: { '2026-04-10': 2 } });
    expect(s.streaks.longest).toEqual({ length: 1, start: '2026-04-10', end: '2026-04-10' });
    expect(s.streaks.current.length).toBe(0);
  });

  it('counts a streak across a month boundary', () => {
    const s = compute({
      year: Y,
      days: { '2026-01-30': 1, '2026-01-31': 1, '2026-02-01': 1, '2026-02-02': 1, '2026-02-04': 1 },
    });
    expect(s.streaks.longest).toEqual({ length: 4, start: '2026-01-30', end: '2026-02-02' });
  });

  it('breaks ties toward the earliest streak', () => {
    const s = compute({
      year: Y,
      days: { '2026-03-01': 1, '2026-03-02': 1, '2026-06-01': 1, '2026-06-02': 1 },
    });
    expect(s.streaks.longest).toEqual({ length: 2, start: '2026-03-01', end: '2026-03-02' });
  });

  it('counts the current streak through periodEnd, or through yesterday when today is 0', () => {
    const now = new Date('2026-06-15T18:00:00Z');
    const days = { '2026-06-12': 1, '2026-06-13': 1, '2026-06-14': 4 };
    const yesterday = compute({ year: Y, days }, now);
    expect(yesterday.streaks.current).toEqual({
      length: 3,
      start: '2026-06-12',
      end: '2026-06-14',
    });

    const today = compute({ year: Y, days: { ...days, '2026-06-15': 1 } }, now);
    expect(today.streaks.current).toEqual({ length: 4, start: '2026-06-12', end: '2026-06-15' });

    const broken = compute({ year: Y, days: { '2026-06-12': 1 } }, now);
    expect(broken.streaks.current.length).toBe(0);
  });

  it('runs streaks up to the last day of the year', () => {
    const s = compute({ year: Y, days: { '2026-12-30': 1, '2026-12-31': 1 } });
    expect(s.streaks.longest).toEqual({ length: 2, start: '2026-12-30', end: '2026-12-31' });
    expect(s.streaks.current).toEqual(s.streaks.longest);
  });

  it('does not count days before the account was created', () => {
    const s = compute({
      year: Y,
      createdAt: '2026-03-03T08:00:00Z',
      days: { '2026-03-01': 1, '2026-03-02': 1, '2026-03-03': 1, '2026-03-04': 1 },
    });
    expect(s.periodStart).toBe('2026-03-03');
    expect(s.totals.elapsedDays).toBe(365 - 61);
    expect(s.totals.activeDays).toBe(2);
    expect(s.streaks.longest).toEqual({ length: 2, start: '2026-03-03', end: '2026-03-04' });
  });
});

describe('rhythm', () => {
  it('handles an all-weekend year', () => {
    const days = Object.fromEntries(datesWhere(Y, (wd) => wd === 0 || wd === 6).map((d) => [d, 1]));
    const s = compute({ year: Y, days });
    expect(s.rhythm.weekendShare).toBe(1);
    expect(s.rhythm.weekdayTotal).toBe(0);
    expect(s.rhythm.weekendTotal).toBe(Object.keys(days).length);
    expect(s.rhythm.busiestWeekday === 0 || s.rhythm.busiestWeekday === 6).toBe(true);
    expect(s.archetype.id).toBe('weekend-warrior');
    expect(s.archetype.score).toBeCloseTo(1 / 0.35, 9);
  });

  it('uses GitHub weekday values and breaks busiest-day ties Monday-first', () => {
    expect(computeRhythm([5, 5], [0, 1]).busiestWeekday).toBe(1);
    expect(computeRhythm([5, 5], [6, 0]).busiestWeekday).toBe(6);
    expect(computeRhythm([5, 5, 5], [3, 2, 0]).busiestWeekday).toBe(2);
    const r = computeRhythm([2, 3, 5], [6, 1, 0]);
    expect(r).toMatchObject({ weekendTotal: 7, weekdayTotal: 3, weekendShare: 0.7 });
  });
});

describe('calendar', () => {
  it('breaks peak day and peak month ties toward the earliest', () => {
    const s = compute({ year: Y, days: { '2026-02-10': 5, '2026-05-01': 5 } });
    expect(s.calendar.peakDay).toEqual({ date: '2026-02-10', count: 5 });
    expect(s.calendar.peakMonth).toEqual({ month: 1, total: 5, share: 0.5 });
    expect(s.calendar.months[4]).toEqual({ month: 4, total: 5, activeDays: 1 });
  });

  it('computes quartile levels from non-zero days', () => {
    expect(nearestRank([1, 2, 3, 4], 0.25)).toBe(1);
    expect(nearestRank([1, 2, 3, 4], 0.75)).toBe(3);
    expect(nearestRank([7], 0.5)).toBe(7);
    expect(computeLevels([0, 1, 2, 3, 4, 8, 0])).toEqual([0, 1, 1, 2, 3, 4, 0]);
    expect(computeLevels([0, 0])).toEqual([0, 0]);
    expect(computeLevels([5, 0, 5])).toEqual([1, 0, 1]);
  });

  it('ignores out-of-year dates, malformed counts and bad weekdays', () => {
    const raw = makeRaw({ year: Y, days: { '2026-01-05': 2 } });
    const weeks = (
      raw.owner as { contributionsCollection: { contributionCalendar: { weeks: unknown[] } } }
    ).contributionsCollection.contributionCalendar.weeks as { contributionDays: object[] }[];
    weeks[0]!.contributionDays.unshift(
      { date: '2025-12-31', weekday: 3, contributionCount: 50 },
      { date: 'not-a-date', weekday: 3, contributionCount: 50 },
    );
    weeks[1]!.contributionDays.push({ date: '2026-01-06', weekday: 9, contributionCount: -4 });
    weeks[2]!.contributionDays.push({
      date: '2026-01-14',
      weekday: 3,
      contributionCount: Number.NaN,
    });
    const s = computeWrappedStats(raw, { year: Y, now: done });
    expect(s.calendar.counts.reduce((a, b) => a + b, 0)).toBe(2);
    expect(s.totals.activeDays).toBe(1);
  });
});

describe('periodEnd mid-year', () => {
  it('zeroes days after periodEnd and marks the year in progress', () => {
    const now = new Date('2026-06-15T09:30:00Z');
    const s = compute(
      { year: Y, days: { '2026-06-01': 3, '2026-06-15': 1, '2026-06-16': 9, '2026-11-01': 9 } },
      now,
    );
    expect(s.periodEnd).toBe('2026-06-15');
    expect(s.isYearComplete).toBe(false);
    expect(s.totals.elapsedDays).toBe(166);
    expect(s.calendar.counts[166]).toBe(0);
    expect(s.calendar.counts[165]).toBe(1);
    expect(s.calendar.counts.reduce((a, b) => a + b, 0)).toBe(4);
    expect(s.totals.activeDays).toBe(2);
    expect(s.calendar.peakDay).toEqual({ date: '2026-06-01', count: 3 });
    expect(() => parseWrappedStats(s)).not.toThrow();
  });

  it('keeps isYearComplete false on Dec 31 and true from Jan 1', () => {
    expect(compute({ year: Y }, new Date('2026-12-31T23:59:59Z')).isYearComplete).toBe(false);
    expect(compute({ year: Y }, new Date('2027-01-01T00:00:00Z')).isYearComplete).toBe(true);
  });
});

describe('leap year (withYear(2028))', () => {
  const L = withYear(2028).year;
  it('indexes 366 days with Feb 29 at index 59', () => {
    const s = compute({ year: L, days: { '2028-02-29': 4, '2028-12-31': 1 } }, endOfYear(L));
    expect(s.calendar.counts).toHaveLength(366);
    expect(s.calendar.counts[59]).toBe(4);
    expect(s.calendar.counts[365]).toBe(1);
    expect(s.totals.elapsedDays).toBe(366);
    expect(s.calendar.peakDay).toEqual({ date: '2028-02-29', count: 4 });
    expect(s.calendar.months[1]).toEqual({ month: 1, total: 4, activeDays: 1 });
    expect(() => parseWrappedStats(s)).not.toThrow();
  });

  it('runs a streak through Feb 29', () => {
    const s = compute(
      { year: L, days: { '2028-02-28': 1, '2028-02-29': 1, '2028-03-01': 1 } },
      endOfYear(L),
    );
    expect(s.streaks.longest).toEqual({ length: 3, start: '2028-02-28', end: '2028-03-01' });
  });
});

describe('languages', () => {
  it('weights by commits × byte share, drops <5% noise and renormalizes', () => {
    const l = computeLanguages([
      repo('me/a', 10, { langs: { Go: 96, Shell: 4 } }),
      repo('me/b', 10, { langs: { Rust: 50, Go: 50 } }),
    ]);
    expect(l.top.map((t) => t.name)).toEqual(['Go', 'Rust']);
    expect(l.top[0]!.share).toBeCloseTo(0.75);
    expect(l.top[1]!.share).toBeCloseTo(0.25);
    expect(l.otherShare).toBe(0);
    expect(l.distinctCount).toBe(2);
  });

  it('keeps the top 4, puts the rest into otherShare and counts languages ≥ 5%', () => {
    const l = computeLanguages([
      repo('me/a', 1, { langs: { A: 30, B: 20, C: 20, D: 15, E: 10, F: 5 } }),
    ]);
    expect(l.top.map((t) => t.name)).toEqual(['A', 'B', 'C', 'D']);
    expect(l.otherShare).toBeCloseTo(0.15);
    expect(l.distinctCount).toBe(6);
  });

  it('breaks share ties by name', () => {
    const l = computeLanguages([repo('me/a', 2, { langs: { Zig: 1, Ada: 1, Lua: 1 } })]);
    expect(l.top.map((t) => t.name)).toEqual(['Ada', 'Lua', 'Zig']);
  });

  it('returns no languages for repos without language data', () => {
    const l = computeLanguages([
      repo('me/a', 5, { primary: null }),
      repo('me/b', 5, { primary: null, noLanguageConnection: true }),
    ]);
    expect(l).toEqual({ top: [], otherShare: 0, distinctCount: 0 });
    const s = compute({
      year: Y,
      days: { '2026-01-02': 30 },
      repos: [repo('me/a', 30, { primary: null })],
    });
    expect(s.languages.top).toEqual([]);
    expect(s.topRepo).toMatchObject({ nameWithOwner: 'me/a', primaryLanguage: null });
  });

  it('falls back to the primary language when no edges are returned', () => {
    const r = repo('me/a', 5, { primary: { name: 'Elm', color: '#60B5CC' } });
    expect(repoLanguageShares(r.repository)).toEqual([
      { lang: { name: 'Elm', color: '#60B5CC' }, share: 1 },
    ]);
    expect(repoLanguageShares(r.repository, ['Elm'])).toEqual([]);
  });

  it('halves fork weight and handles forks-only users', () => {
    const mixed = computeLanguages([
      repo('me/own', 10, { langs: { Go: 1 } }),
      repo('me/fork', 10, { langs: { C: 1 }, fork: true }),
    ]);
    expect(mixed.top[0]).toMatchObject({ name: 'Go' });
    expect(mixed.top[0]!.share).toBeCloseTo(2 / 3);

    const s = compute({
      year: Y,
      days: { '2026-01-05': 30 },
      repos: [
        repo('me/upstream-a', 20, { langs: { Go: 1 }, fork: true, stars: 1 }),
        repo('me/upstream-b', 10, { langs: { C: 1 }, fork: true }),
      ],
    });
    expect(s.languages.top.map((t) => t.name)).toEqual(['Go', 'C']);
    expect(s.languages.top[0]!.share).toBeCloseTo(2 / 3);
    expect(s.topRepo?.nameWithOwner).toBe('me/upstream-a');
  });

  it('skips repos without commits and honours the ignore list', () => {
    const l = computeLanguages(
      [
        repo('me/a', 0, { langs: { Go: 1 } }),
        repo('me/b', 3, { langs: { 'Jupyter Notebook': 9, Python: 1 } }),
      ],
      ['Jupyter Notebook'],
    );
    expect(l.top).toEqual([{ name: 'Python', color: '#123456', share: 1 }]);
  });

  it('uses linguist colors with a fallback', () => {
    expect(languageColor({ name: 'Go', color: '#00add8' })).toBe('#00ADD8');
    expect(languageColor({ name: 'X', color: null })).toBe(FALLBACK_LANGUAGE_COLOR);
    expect(languageColor({ name: 'X', color: 'red' })).toBe(FALLBACK_LANGUAGE_COLOR);
    expect(languageColor(null)).toBe(FALLBACK_LANGUAGE_COLOR);
    const l = computeLanguages([repo('me/a', 1, { langs: { X: 1 }, colors: { X: null } })]);
    expect(l.top[0]!.color).toBe(FALLBACK_LANGUAGE_COLOR);
  });

  it('picks a WCAG-contrast label tone', () => {
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1);
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('nope')).toBeCloseTo(relativeLuminance(FALLBACK_LANGUAGE_COLOR));
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21);
    expect(labelToneOn('#f1e05a')).toBe('dark'); // JavaScript yellow
    expect(labelToneOn('#000080')).toBe('light'); // Lua navy
  });
});

describe('private repos', () => {
  const repos = [
    repo('me/secret', 50, { langs: { Go: 1 }, isPrivate: true }),
    repo('me/public', 5, { langs: { Rust: 1 } }),
  ];

  it('are filtered under the public scope', () => {
    const s = compute({ year: Y, days: { '2026-01-02': 55 }, repos });
    expect(s.dataScope).toBe('public');
    expect(s.topRepo?.nameWithOwner).toBe('me/public');
    expect(s.languages.top.map((t) => t.name)).toEqual(['Rust']);
  });

  it('are kept under the viewer scope', () => {
    const s = computeWrappedStats(makeRaw({ year: Y, days: { '2026-01-02': 55 }, repos }), {
      year: Y,
      now: done,
      scope: 'viewer',
    });
    expect(s.dataScope).toBe('viewer');
    expect(s.topRepo?.nameWithOwner).toBe('me/secret');
    expect(s.languages.top.map((t) => t.name)).toEqual(['Go', 'Rust']);
  });
});

describe('impact', () => {
  it('breaks top-repo ties by stars, then name', () => {
    expect(
      computeTopRepo([
        repo('me/b', 5, { stars: 1 }),
        repo('me/a', 5, { stars: 9 }),
        repo('me/c', 4, { stars: 99 }),
      ])?.nameWithOwner,
    ).toBe('me/a');
    expect(computeTopRepo([repo('me/b', 5), repo('me/a', 5), repo('me/c', 5)])?.nameWithOwner).toBe(
      'me/a',
    );
    expect(computeTopRepo([repo('me/z', 5), repo('me/y', 5)])?.nameWithOwner).toBe('me/y');
    expect(computeTopRepo([repo('me/a', 0)])).toBeNull();
    expect(computeTopRepo([])).toBeNull();
  });

  it('reports the top repo with its primary language', () => {
    const top = computeTopRepo([
      repo('me/a', 7, { langs: { Go: 1 }, colors: { Go: '#00ADD8' }, stars: -2 }),
    ]);
    expect(top).toEqual({
      nameWithOwner: 'me/a',
      url: 'https://github.com/me/a',
      stars: 0,
      commits: 7,
      primaryLanguage: { name: 'Go', color: '#00ADD8' },
    });
  });

  it('clamps merged PRs to opened PRs only when opened is smaller and positive', () => {
    expect(clampMergedPullRequests(12, 10)).toBe(10);
    expect(clampMergedPullRequests(8, 10)).toBe(8);
    expect(clampMergedPullRequests(12, 0)).toBe(12);
    expect(clampMergedPullRequests(-1, 0)).toBe(0);
    const s = compute({
      year: Y,
      days: { '2026-01-02': 40 },
      merged: 55,
      collection: { totalPullRequestContributions: 50 },
    });
    expect(s.totals.mergedPullRequests).toBe(50);
    expect(s.archetype.signals.mergedPullRequestsRaw).toBe(55);
    expect(s.archetype.signals.mergedPullRequests).toBe(50);
    expect(s.archetype.id).toBe('merge-machine');
  });
});
