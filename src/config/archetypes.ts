/**
 * Dev Archetype thresholds and priority order (plan §3.3.5).
 *
 * Each candidate's score is normalized so that its threshold maps to 1.0; a score
 * ≥ 1 qualifies. Scores are capped at `SCORE_CAP`. Ties between qualifiers go to the
 * earlier entry of `ARCHETYPE_PRIORITY`.
 *
 * Calibrated against the fixture set with `pnpm calibrate` (target: no archetype
 * above 35% of fixtures, every archetype reachable). Re-run it after changing values.
 */
import type { ArchetypeId } from '@/core/types';

/** Contributions below this take the low-activity path (`quiet-builder`). */
export const LOW_ACTIVITY_CONTRIBUTIONS = 10;

/** Upper bound of every candidate score. */
export const SCORE_CAP = 3;

/** Score-and-pick candidates, in tie-break priority order. */
export const ARCHETYPE_PRIORITY = [
  'streak-machine',
  'weekend-warrior',
  'reviewer',
  'polyglot',
  'merge-machine',
  'sprinter',
  'marathoner',
  'commit-cannon',
] as const satisfies readonly ArchetypeId[];

export type CandidateArchetypeId = (typeof ARCHETYPE_PRIORITY)[number];

/** Used when no candidate qualifies. */
export const FALLBACK_ARCHETYPE = 'steady-shipper' satisfies ArchetypeId;
/** Used on the low-activity path. */
export const LOW_ACTIVITY_ARCHETYPE = 'quiet-builder' satisfies ArchetypeId;

export const ARCHETYPE_THRESHOLDS = {
  /** `S ≥ minStreak`; score `S / minStreak`. */
  streakMachine: { minStreak: 30 },
  /** `W ≥ minWeekendShare && T ≥ minContributions`; score `W / minWeekendShare` (baseline 2/7 ≈ 0.286). */
  weekendWarrior: { minWeekendShare: 0.35, minContributions: 50 },
  /** `R ≥ minReviews && R ≥ ratio·max(1,P)`; score `R / (ratio·max(1,P))`. */
  reviewer: { minReviews: 25, reviewToPrRatio: 1.5 },
  /** `L ≥ minLanguages && Ltop < maxTopShare`; score `L / minLanguages`. */
  polyglot: { minLanguages: 5, maxTopShare: 0.5 },
  /** `M ≥ minMerged`; score `M / minMerged`. */
  mergeMachine: { minMerged: 50 },
  /** `PM ≥ minPeakMonthShare && T ≥ minContributions`; score `PM / minPeakMonthShare`. */
  sprinter: { minPeakMonthShare: 0.3, minContributions: 100 },
  /** `A ≥ minActiveRatio && D ≥ minElapsedDays`; score `A / minActiveRatio`. */
  marathoner: { minActiveRatio: 0.6, minElapsedDays: 60 },
  /** `T ≥ minContributions`; score `T / minContributions`. */
  commitCannon: { minContributions: 1500 },
} as const;
