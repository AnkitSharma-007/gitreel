import { describe, expect, it } from 'vitest';

import { ARCHETYPE_PRIORITY } from '@/config/archetypes';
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

  it('picks the highest score and reports the runner-up', () => {
    const r = pick({ longestStreak: 45, mergedPullRequests: 100 });
    expect(r).toMatchObject({ id: 'merge-machine', score: 2, runnerUp: 'streak-machine' });
  });

  it('breaks score ties with the priority order', () => {
    const r = pick({ longestStreak: 60, contributions: 3000, mergedPullRequests: 100 });
    expect(r).toMatchObject({ id: 'streak-machine', score: 2, runnerUp: 'merge-machine' });
    expect(ARCHETYPE_PRIORITY[0]).toBe('streak-machine');
  });
});
