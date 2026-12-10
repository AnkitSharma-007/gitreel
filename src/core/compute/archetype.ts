/**
 * Dev Archetype: score-and-pick (plan §3.3.5). Thresholds live in
 * `src/config/archetypes.ts`.
 */
import {
  ARCHETYPE_PRIORITY,
  ARCHETYPE_THRESHOLDS as TH,
  FALLBACK_ARCHETYPE,
  LOW_ACTIVITY_ARCHETYPE,
  LOW_ACTIVITY_CONTRIBUTIONS,
  SCORE_CAP,
  type CandidateArchetypeId,
} from '@/config/archetypes';
import type { WrappedStats } from '../types';

/** The inputs of the archetype formulas. Also stored as `archetype.signals`. */
export interface ArchetypeSignals {
  /** T */
  contributions: number;
  /** D */
  elapsedDays: number;
  /** S */
  longestStreak: number;
  /** W */
  weekendShare: number;
  /** R */
  reviews: number;
  /** P */
  pullRequests: number;
  /** M (clamped, used by the formula) */
  mergedPullRequests: number;
  /** Raw search `issueCount` before clamping. */
  mergedPullRequestsRaw: number;
  /** L */
  distinctLanguages: number;
  /** Ltop (1 when no languages) */
  topLanguageShare: number;
  /** PM (0 when no contributions) */
  peakMonthShare: number;
  /** A = activeDays / D */
  activeDayRatio: number;
}

export type StatsForArchetype = Pick<
  WrappedStats,
  'totals' | 'streaks' | 'rhythm' | 'languages' | 'calendar'
>;

export function archetypeSignals(s: StatsForArchetype, mergedRaw: number): ArchetypeSignals {
  const D = Math.max(1, s.totals.elapsedDays);
  return {
    contributions: s.totals.contributions,
    elapsedDays: s.totals.elapsedDays,
    longestStreak: s.streaks.longest.length,
    weekendShare: s.rhythm.weekendShare,
    reviews: s.totals.reviews,
    pullRequests: s.totals.pullRequests,
    mergedPullRequests: s.totals.mergedPullRequests,
    mergedPullRequestsRaw: mergedRaw,
    distinctLanguages: s.languages.distinctCount,
    topLanguageShare: s.languages.top[0]?.share ?? 1,
    peakMonthShare: s.calendar.peakMonth?.share ?? 0,
    activeDayRatio: s.totals.activeDays / D,
  };
}

export interface CandidateScore {
  id: CandidateArchetypeId;
  qualifies: boolean;
  /** Normalized score, capped at `SCORE_CAP` (≥ 1 when qualifying). */
  score: number;
}

/** Every candidate's score, in priority order. */
export function scoreArchetypes(x: ArchetypeSignals): CandidateScore[] {
  const T = x.contributions;
  const prBase = TH.reviewer.reviewToPrRatio * Math.max(1, x.pullRequests);
  const table: Record<CandidateArchetypeId, { qualifies: boolean; score: number }> = {
    'streak-machine': {
      qualifies: x.longestStreak >= TH.streakMachine.minStreak,
      score: x.longestStreak / TH.streakMachine.minStreak,
    },
    'weekend-warrior': {
      qualifies:
        x.weekendShare >= TH.weekendWarrior.minWeekendShare &&
        T >= TH.weekendWarrior.minContributions,
      score: x.weekendShare / TH.weekendWarrior.minWeekendShare,
    },
    reviewer: {
      qualifies: x.reviews >= TH.reviewer.minReviews && x.reviews >= prBase,
      score: x.reviews / prBase,
    },
    polyglot: {
      qualifies:
        x.distinctLanguages >= TH.polyglot.minLanguages &&
        x.topLanguageShare < TH.polyglot.maxTopShare,
      score: x.distinctLanguages / TH.polyglot.minLanguages,
    },
    'merge-machine': {
      qualifies: x.mergedPullRequests >= TH.mergeMachine.minMerged,
      score: x.mergedPullRequests / TH.mergeMachine.minMerged,
    },
    sprinter: {
      qualifies:
        x.peakMonthShare >= TH.sprinter.minPeakMonthShare && T >= TH.sprinter.minContributions,
      score: x.peakMonthShare / TH.sprinter.minPeakMonthShare,
    },
    marathoner: {
      qualifies:
        x.activeDayRatio >= TH.marathoner.minActiveRatio &&
        x.elapsedDays >= TH.marathoner.minElapsedDays,
      score: x.activeDayRatio / TH.marathoner.minActiveRatio,
    },
    'commit-cannon': {
      qualifies: T >= TH.commitCannon.minContributions,
      score: T / TH.commitCannon.minContributions,
    },
  };
  return ARCHETYPE_PRIORITY.map((id) => ({
    id,
    qualifies: table[id].qualifies,
    score: Math.min(SCORE_CAP, table[id].score),
  }));
}

/**
 * `T < 10` → `quiet-builder`. Otherwise the highest-scoring qualifier wins
 * (ties → priority order) and the second qualifier is the runner-up. No qualifier →
 * `steady-shipper`. Both fallbacks score 1.
 */
export function pickArchetype(x: ArchetypeSignals): WrappedStats['archetype'] {
  const signals = { ...x } as unknown as Record<string, number>;
  if (x.contributions < LOW_ACTIVITY_CONTRIBUTIONS) {
    return { id: LOW_ACTIVITY_ARCHETYPE, score: 1, runnerUp: null, signals };
  }
  const ranked = scoreArchetypes(x)
    .map((c, priority) => ({ ...c, priority }))
    .filter((c) => c.qualifies)
    .sort((a, b) => b.score - a.score || a.priority - b.priority);

  const [winner, second] = ranked;
  if (!winner) return { id: FALLBACK_ARCHETYPE, score: 1, runnerUp: null, signals };
  return { id: winner.id, score: winner.score, runnerUp: second?.id ?? null, signals };
}
