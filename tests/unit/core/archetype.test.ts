import { describe, expect, it } from 'vitest';

import { ARCHETYPE_PRIORITY, SCORE_CAP } from '@/config/archetypes';
import { pickArchetype, scoreArchetypes, type ArchetypeSignals } from '@/core/compute';

/** A normal year that qualifies for nothing. */
const base: ArchetypeSignals = {
  contributions: 300,
  elapsedDays: 365,
  longestStreak: 8,
  weekendShare: 0.2,
  reviews: 10,
  pullRequests: 20,
  mergedPullRequests: 15,
  mergedPullRequestsRaw: 15,
  distinctLanguages: 2,
  topLanguageShare: 0.7,
  peakMonthShare: 0.15,
  activeDayRatio: 0.3,
};
const pick = (over: Partial<ArchetypeSignals>) => pickArchetype({ ...base, ...over });

describe('pickArchetype', () => {
  it('falls back to steady-shipper when nothing qualifies', () => {
    expect(pick({})).toMatchObject({ id: 'steady-shipper', score: 1, runnerUp: null });
    expect(scoreArchetypes(base).every((c) => !c.qualifies)).toBe(true);
  });

  it('takes the low-activity path below 10 contributions, whatever else qualifies', () => {
    expect(pick({ contributions: 9, longestStreak: 90 })).toMatchObject({
      id: 'quiet-builder',
      score: 1,
    });
    expect(pick({ contributions: 10 }).id).toBe('steady-shipper');
  });

  it.each([
    ['streak-machine', { longestStreak: 30 }, { longestStreak: 29 }],
    [
      'weekend-warrior',
      { weekendShare: 0.35, contributions: 50 },
      { weekendShare: 0.35, contributions: 49 },
    ],
    ['reviewer', { reviews: 30, pullRequests: 20 }, { reviews: 29, pullRequests: 20 }],
    [
      'polyglot',
      { distinctLanguages: 5, topLanguageShare: 0.49 },
      { distinctLanguages: 5, topLanguageShare: 0.5 },
    ],
    ['merge-machine', { mergedPullRequests: 50 }, { mergedPullRequests: 49 }],
    [
      'sprinter',
      { peakMonthShare: 0.3, contributions: 100 },
      { peakMonthShare: 0.3, contributions: 99 },
    ],
    [
      'marathoner',
      { activeDayRatio: 0.6, elapsedDays: 60 },
      { activeDayRatio: 0.6, elapsedDays: 59 },
    ],
    ['commit-cannon', { contributions: 1500 }, { contributions: 1499 }],
  ] as const)('%s qualifies exactly at its threshold', (id, at, below) => {
    expect(pick(at)).toMatchObject({ id, score: 1 });
    expect(pick(below).id).toBe('steady-shipper');
  });

  it('needs 25 reviews even with no PRs (P counts as 1)', () => {
    expect(pick({ reviews: 25, pullRequests: 0 })).toMatchObject({ id: 'reviewer', score: 3 });
    expect(pick({ reviews: 24, pullRequests: 0 }).id).toBe('steady-shipper');
  });

  it('picks the highest score and reports the runner-up', () => {
    const r = pick({ longestStreak: 45, mergedPullRequests: 100 });
    expect(r).toMatchObject({ id: 'merge-machine', score: 2, runnerUp: 'streak-machine' });
  });

  it('breaks score ties with the priority order', () => {
    const r = pick({ longestStreak: 60, contributions: 3000, mergedPullRequests: 100 });
    expect(r).toMatchObject({ id: 'streak-machine', score: 2, runnerUp: 'merge-machine' });
    expect(ARCHETYPE_PRIORITY[0]).toBe('streak-machine');
  });

  it(`caps scores at ${SCORE_CAP}`, () => {
    const r = pick({
      longestStreak: 365,
      contributions: 1_000_000,
      reviews: 5000,
      pullRequests: 1,
    });
    expect(r.score).toBe(SCORE_CAP);
    expect(r).toMatchObject({ id: 'streak-machine', runnerUp: 'reviewer' });
    expect(
      scoreArchetypes({ ...base, reviews: 5000, pullRequests: 1 }).find((c) => c.id === 'reviewer')
        ?.score,
    ).toBe(3);
  });

  it('stores the signals it used', () => {
    expect(pick({}).signals).toEqual({ ...base });
  });
});
