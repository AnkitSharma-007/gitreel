/**
 * Streak formulas (plan §3.3.2).
 */
import type { DateRange, WrappedStats } from '../types';
import { dateKeyOfIndex, type Period } from '../dates';

const EMPTY: DateRange = { length: 0, start: null, end: null };

function range(year: number, start: number, end: number): DateRange {
  return {
    length: end - start + 1,
    start: dateKeyOfIndex(year, start),
    end: dateKeyOfIndex(year, end),
  };
}

/**
 * - `longest`: the longest run of days with count > 0 in `periodStart..periodEnd`
 *   (ties → earliest start).
 * - `current`: the run ending on `periodEnd`, or on `periodEnd − 1` when `periodEnd`
 *   has no contributions yet (today is not over).
 */
export function computeStreaks(counts: readonly number[], period: Period): WrappedStats['streaks'] {
  const { year, startIndex, endIndex } = period;
  const active = (i: number) => (counts[i] ?? 0) > 0;

  let longest = EMPTY;
  let runStart = -1;
  for (let i = startIndex; i <= endIndex + 1; i++) {
    if (i <= endIndex && active(i)) {
      if (runStart < 0) runStart = i;
      continue;
    }
    if (runStart >= 0) {
      const len = i - runStart;
      if (len > longest.length) longest = range(year, runStart, i - 1);
      runStart = -1;
    }
  }

  let currentEnd = endIndex;
  if (!active(currentEnd)) currentEnd -= 1;
  let current = EMPTY;
  if (currentEnd >= startIndex && active(currentEnd)) {
    let s = currentEnd;
    while (s - 1 >= startIndex && active(s - 1)) s -= 1;
    current = range(year, s, currentEnd);
  }

  return { longest, current };
}
