/**
 * Calendar formulas (plan §3.3.1).
 */
import type { RawContributionCalendar } from '../raw';
import type { CalendarLevel, WrappedStats } from '../types';
import { dateKeyOfIndex, dayIndexInYear, monthOfIndex, weekdayOfKey, type Period } from '../dates';

export interface DayGrid {
  /** Per day of year; 0 outside the period. */
  counts: number[];
  /** Per day of year: GitHub's `weekday` when returned, else derived from the date. */
  weekdays: number[];
}

/**
 * Flattens the GitHub calendar into per-day arrays indexed by day of year. Days
 * outside `year`, before `periodStart` or after `periodEnd` count as 0. Negative or
 * non-finite counts are treated as 0.
 */
export function buildDayGrid(calendar: RawContributionCalendar, period: Period): DayGrid {
  const { year, daysInYear, startIndex, endIndex } = period;
  const counts = new Array<number>(daysInYear).fill(0);
  const weekdays = Array.from({ length: daysInYear }, (_, i) =>
    weekdayOfKey(dateKeyOfIndex(year, i)),
  );

  for (const week of calendar.weeks) {
    for (const day of week.contributionDays) {
      const i = dayIndexInYear(day.date, year);
      if (i < 0) continue;
      if (Number.isInteger(day.weekday) && day.weekday >= 0 && day.weekday <= 6) {
        weekdays[i] = day.weekday;
      }
      if (i < startIndex || i > endIndex) continue;
      const c = day.contributionCount;
      counts[i] = Number.isFinite(c) && c > 0 ? Math.floor(c) : 0;
    }
  }
  return { counts, weekdays };
}

/**
 * Nearest-rank percentile of an ascending-sorted, non-empty array:
 * the smallest value with at least `p` of the values at or below it.
 */
export function nearestRank(sortedAsc: readonly number[], p: number): number {
  const n = sortedAsc.length;
  const rank = Math.min(n, Math.max(1, Math.ceil(p * n)));
  return sortedAsc[rank - 1] as number;
}

/**
 * Heatmap levels: 0 for no contributions; otherwise 1–4 by the 25th/50th/75th
 * nearest-rank percentiles (Q1, Q2, Q3) of the non-zero counts:
 * `c ≤ Q1 → 1`, `c ≤ Q2 → 2`, `c ≤ Q3 → 3`, else 4.
 */
export function computeLevels(counts: readonly number[]): CalendarLevel[] {
  const nonZero = counts.filter((c) => c > 0).sort((a, b) => a - b);
  if (nonZero.length === 0) return counts.map(() => 0);
  const q1 = nearestRank(nonZero, 0.25);
  const q2 = nearestRank(nonZero, 0.5);
  const q3 = nearestRank(nonZero, 0.75);
  return counts.map((c): CalendarLevel => {
    if (c <= 0) return 0;
    if (c <= q1) return 1;
    if (c <= q2) return 2;
    if (c <= q3) return 3;
    return 4;
  });
}

/**
 * Months, peak month and peak day. Peak month `share` is relative to the calendar
 * total (Σ counts), which equals `totalContributions` for real responses; using the
 * calendar keeps the 12 month shares summing to 1 even for truncated snapshots.
 */
export function computeCalendar(counts: readonly number[], year: number): WrappedStats['calendar'] {
  const months = Array.from({ length: 12 }, (_, month) => ({ month, total: 0, activeDays: 0 }));
  let sum = 0;
  let peakDayIndex = -1;
  let peakDayCount = 0;

  counts.forEach((c, i) => {
    const m = months[monthOfIndex(year, i)] as (typeof months)[number];
    m.total += c;
    if (c > 0) m.activeDays += 1;
    sum += c;
    if (c > peakDayCount) {
      peakDayCount = c;
      peakDayIndex = i;
    }
  });

  let peakMonth: WrappedStats['calendar']['peakMonth'] = null;
  if (sum > 0) {
    let best = months[0] as (typeof months)[number];
    for (const m of months) if (m.total > best.total) best = m;
    peakMonth = { month: best.month, total: best.total, share: best.total / sum };
  }

  return {
    counts: [...counts],
    levels: computeLevels(counts),
    months,
    peakMonth,
    peakDay:
      peakDayIndex < 0 ? null : { date: dateKeyOfIndex(year, peakDayIndex), count: peakDayCount },
  };
}
