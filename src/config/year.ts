/**
 * Year handling (plan §3.5). Pure functions of `(year, now)`: nothing here reads the
 * clock, so callers always pass `now` in.
 *
 * The top-level exports are bound to `TARGET_YEAR`. `withYear(Y)` returns the same
 * helpers bound to another year. It exists for tests (e.g. a leap year) and
 * never changes the exported defaults.
 */
import {
  FINAL_YEAR_TTL_SECONDS,
  TARGET_YEAR,
  WRAPPED_FRESH_TTL_SECONDS,
  WRAPPED_HARD_TTL_SECONDS,
} from './app';

export type YearStatus = 'upcoming' | 'in-progress' | 'complete';

export interface YearBounds {
  year: number;
  /** `Y-01-01T00:00:00Z` */
  from: string;
  /** `Y-12-31T23:59:59Z` (last whole second of the year) */
  to: string;
  daysInYear: 365 | 366;
}

/** The window sent to GitHub GraphQL `contributionsCollection(from, to)`. */
export interface QueryWindow {
  from: string;
  /** `min(now, yearEnd)`, truncated to whole seconds, never before `from`. */
  to: string;
}

export interface CacheTtl {
  status: YearStatus;
  /** Served as fresh for this long. */
  freshSeconds: number;
  /** Kept (served stale while revalidating) for this long. */
  hardSeconds: number;
}

export interface InProgressTtl {
  freshSeconds: number;
  hardSeconds: number;
}

export interface YearHelpers {
  readonly year: number;
  yearBounds(): YearBounds;
  queryWindow(now: Date): QueryWindow;
  yearStatus(now: Date): YearStatus;
  /**
   * Human label for the period covered by a stats snapshot:
   * - complete year with full data: `"{year}"`;
   * - otherwise: `"{year} so far · through {Mon D}"`, the date being `periodEnd`
   *   formatted in `locale`, in UTC (the query window is defined in UTC).
   *
   * A snapshot that ends before year end keeps the "so far" label even after the
   * year is complete, so a label never claims more data than it has.
   */
  yearLabel(periodEnd: Date | string, now: Date, locale?: string): string;
  /**
   * Year-aware cache TTLs. In progress (or upcoming): `inProgress`, which defaults to
   * the §8.1 defaults (12 h fresh / 7 d hard). Complete: `FINAL_YEAR_TTL_SECONDS` for both.
   */
  cacheTtl(now: Date, inProgress?: InProgressTtl): CacheTtl;
}

const DEFAULT_LOCALE = 'en-US';

export function withYear(year: number): YearHelpers {
  if (!Number.isInteger(year) || year < 1970 || year > 9999) {
    throw new RangeError(`withYear: invalid year ${String(year)}`);
  }

  const startMs = Date.UTC(year, 0, 1);
  const nextStartMs = Date.UTC(year + 1, 0, 1);
  const endMs = nextStartMs - 1_000; // Dec 31, 23:59:59Z
  const daysInYear = Math.round((nextStartMs - startMs) / 86_400_000) as 365 | 366;
  const bounds: YearBounds = Object.freeze({
    year,
    from: isoSeconds(startMs),
    to: isoSeconds(endMs),
    daysInYear,
  });

  function yearStatus(now: Date): YearStatus {
    const t = timeOf(now, 'now');
    if (t < startMs) return 'upcoming';
    if (t >= nextStartMs) return 'complete';
    return 'in-progress';
  }

  function queryWindow(now: Date): QueryWindow {
    const t = timeOf(now, 'now');
    const toMs = Math.max(startMs, Math.min(t, endMs));
    return { from: bounds.from, to: isoSeconds(toMs) };
  }

  function yearLabel(periodEnd: Date | string, now: Date, locale: string = DEFAULT_LOCALE): string {
    const endT = timeOf(
      typeof periodEnd === 'string' ? new Date(periodEnd) : periodEnd,
      'periodEnd',
    );
    const coversWholeYear = Math.floor(endT / 1_000) * 1_000 >= endMs;
    if (yearStatus(now) === 'complete' && coversWholeYear) return String(year);

    const date = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(endT);
    return `${year} so far · through ${date}`;
  }

  function cacheTtl(
    now: Date,
    inProgress: InProgressTtl = {
      freshSeconds: WRAPPED_FRESH_TTL_SECONDS,
      hardSeconds: WRAPPED_HARD_TTL_SECONDS,
    },
  ): CacheTtl {
    const status = yearStatus(now);
    if (status === 'complete') {
      return { status, freshSeconds: FINAL_YEAR_TTL_SECONDS, hardSeconds: FINAL_YEAR_TTL_SECONDS };
    }
    return { status, freshSeconds: inProgress.freshSeconds, hardSeconds: inProgress.hardSeconds };
  }

  return Object.freeze({
    year,
    yearBounds: () => bounds,
    queryWindow,
    yearStatus,
    yearLabel,
    cacheTtl,
  });
}

function timeOf(d: Date, name: string): number {
  const t = d.getTime();
  if (Number.isNaN(t)) throw new RangeError(`${name} is an invalid date`);
  return t;
}

/** ISO 8601 in UTC without milliseconds: `YYYY-MM-DDTHH:mm:ssZ`. */
function isoSeconds(ms: number): string {
  return new Date(Math.floor(ms / 1_000) * 1_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const current = withYear(TARGET_YEAR);

export const yearBounds = current.yearBounds;
export const queryWindow = current.queryWindow;
export const yearStatus = current.yearStatus;
export const yearLabel = current.yearLabel;
export const cacheTtl = current.cacheTtl;
