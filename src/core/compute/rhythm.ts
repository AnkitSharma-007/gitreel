/**
 * Weekly rhythm (plan §3.3.2, "Rhythm").
 */
import type { WrappedStats } from '../types';

/** Tie-break order for `busiestWeekday`: Monday first, Sunday last. */
export const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0] as const;

/** Weekday/weekend math uses GitHub's `weekday` per day (0 = Sunday). */
export function computeRhythm(
  counts: readonly number[],
  weekdays: readonly number[],
): WrappedStats['rhythm'] {
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  counts.forEach((c, i) => {
    const wd = weekdays[i] ?? 0;
    byWeekday[wd] = (byWeekday[wd] ?? 0) + c;
  });

  const weekendTotal = (byWeekday[0] ?? 0) + (byWeekday[6] ?? 0);
  const total = byWeekday.reduce((a, b) => a + b, 0);
  const weekdayTotal = total - weekendTotal;

  let busiestWeekday: number = MONDAY_FIRST[0];
  for (const wd of MONDAY_FIRST) {
    if ((byWeekday[wd] ?? 0) > (byWeekday[busiestWeekday] ?? 0)) busiestWeekday = wd;
  }

  return {
    byWeekday,
    weekdayTotal,
    weekendTotal,
    weekendShare: weekendTotal / Math.max(1, total),
    busiestWeekday,
  };
}
