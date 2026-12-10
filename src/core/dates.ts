/**
 * Calendar-date helpers for compute. Pure: `now` is always passed in.
 *
 * A "date key" is a `YYYY-MM-DD` string. All math is in UTC on whole days, which
 * matches GitHub's contribution calendar dates (no timezone parameter exists).
 */
import { withYear } from '@/config/year';

const DAY_MS = 86_400_000;
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** UTC midnight (ms) of a `YYYY-MM-DD` key, or `NaN` if malformed or not a real date. */
export function parseDateKey(key: string): number {
  const m = DATE_KEY.exec(key);
  if (!m) return Number.NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo || back.getUTCDate() !== d) {
    return Number.NaN;
  }
  return ms;
}

/** `YYYY-MM-DD` of the UTC day containing `ms`. */
export function toDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOfKey(key: string): number {
  return new Date(parseDateKey(key)).getUTCDay();
}

/** UTC midnight of Jan 1 of `year`. */
function yearStartMs(year: number): number {
  return Date.UTC(year, 0, 1);
}

/** 0-based day of year of `key` within `year`, or -1 if `key` is not a date in `year`. */
export function dayIndexInYear(key: string, year: number): number {
  const ms = parseDateKey(key);
  if (Number.isNaN(ms) || new Date(ms).getUTCFullYear() !== year) return -1;
  return Math.round((ms - yearStartMs(year)) / DAY_MS);
}

/** Date key of the 0-based day `index` of `year`. */
export function dateKeyOfIndex(year: number, index: number): string {
  return toDateKey(yearStartMs(year) + index * DAY_MS);
}

/** 0-based month (0 = January) of day `index` of `year`. */
export function monthOfIndex(year: number, index: number): number {
  return new Date(yearStartMs(year) + index * DAY_MS).getUTCMonth();
}

export interface Period {
  year: number;
  daysInYear: 365 | 366;
  /** `YYYY-MM-DD` */
  periodStart: string;
  /** `YYYY-MM-DD` */
  periodEnd: string;
  /** Day-of-year index of `periodStart` (0-based). */
  startIndex: number;
  /** Day-of-year index of `periodEnd` (0-based, inclusive). */
  endIndex: number;
  /** `endIndex - startIndex + 1` (≥ 1). */
  elapsedDays: number;
  isYearComplete: boolean;
}

/**
 * The counted period of a year (plan §3.2):
 * - `periodEnd` = min(UTC day of `now`, Dec 31), clamped to Jan 1 for an upcoming year;
 * - `periodStart` = max(Jan 1, UTC day of `accountCreatedAt`), never after `periodEnd`.
 *
 * The clamps only matter for degenerate inputs (an upcoming year, an account created
 * after `now`); they keep `elapsedDays ≥ 1` so ratios never divide by zero.
 */
export function periodOf(year: number, now: Date, accountCreatedAt: string): Period {
  const helpers = withYear(year);
  const { daysInYear } = helpers.yearBounds();
  const lastIndex = daysInYear - 1;
  const nowMs = now.getTime();
  if (Number.isNaN(nowMs)) throw new RangeError('now is an invalid date');

  const todayIndex = Math.floor((nowMs - yearStartMs(year)) / DAY_MS);
  const endIndex = clamp(todayIndex, 0, lastIndex);

  const createdMs = Date.parse(accountCreatedAt);
  const createdIndex = Number.isNaN(createdMs)
    ? 0
    : Math.floor((createdMs - yearStartMs(year)) / DAY_MS);
  const startIndex = clamp(createdIndex, 0, endIndex);

  return {
    year,
    daysInYear,
    periodStart: dateKeyOfIndex(year, startIndex),
    periodEnd: dateKeyOfIndex(year, endIndex),
    startIndex,
    endIndex,
    elapsedDays: endIndex - startIndex + 1,
    isYearComplete: helpers.yearStatus(now) === 'complete',
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
