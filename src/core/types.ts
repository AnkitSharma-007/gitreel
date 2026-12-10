/**
 * `WrappedStats`: the computed, cacheable result for one user and one year (plan §3.2).
 * It is the only input of the story, the video export and the OG image. Copy is NOT
 * part of it (see `src/core/copy`).
 *
 * Index conventions (all 0-based):
 * - `calendar.counts[i]` / `levels[i]`: i = 0 is Jan 1 of `year`.
 * - `calendar.months[m].month`, `peakMonth.month`: 0 = January … 11 = December.
 * - `rhythm.byWeekday[d]`, `busiestWeekday`: 0 = Sunday … 6 = Saturday.
 *
 * Dates are `YYYY-MM-DD` calendar dates; timestamps are ISO 8601 UTC.
 * Shares are fractions in [0, 1], unrounded.
 *
 * FROZEN CONTRACT (owner P02). Mirrored by the Zod schema in `src/core/schema.ts`.
 */

export type Tone = 'clean' | 'roast';
export type Ratio = '9:16' | '16:9';
export type DataScope = 'public' | 'viewer';

export type ArchetypeId =
  | 'streak-machine'
  | 'weekend-warrior'
  | 'reviewer'
  | 'polyglot'
  | 'merge-machine'
  | 'sprinter'
  | 'marathoner'
  | 'commit-cannon'
  | 'steady-shipper' // fallback for normal activity
  | 'quiet-builder'; // low-activity path

/** Every archetype id, in the §3.3.5 table order followed by the two fallbacks. */
export const ARCHETYPE_IDS = [
  'streak-machine',
  'weekend-warrior',
  'reviewer',
  'polyglot',
  'merge-machine',
  'sprinter',
  'marathoner',
  'commit-cannon',
  'steady-shipper',
  'quiet-builder',
] as const satisfies readonly ArchetypeId[];

/** Heatmap intensity: 0 = no contributions, 1–4 = quartiles of non-zero days. */
export type CalendarLevel = 0 | 1 | 2 | 3 | 4;

export const SCHEMA_VERSION = 1;

export interface DateRange {
  length: number;
  /** `YYYY-MM-DD`, or `null` when `length` is 0. */
  start: string | null;
  /** `YYYY-MM-DD` (inclusive), or `null` when `length` is 0. */
  end: string | null;
}

export interface LanguageShare {
  name: string;
  /** `#RRGGBB` (linguist color, fallback `#8B949E`). */
  color: string;
  share: number;
}

export interface WrappedStats {
  schemaVersion: 1;
  /** The edition year (`TARGET_YEAR` when computed by the service). */
  year: number;
  /** ISO timestamp of computation (the `now` passed to compute). */
  generatedAt: string;
  /** `YYYY-MM-DD` = max(Jan 1, account creation date). */
  periodStart: string;
  /** `YYYY-MM-DD`, last counted day = min(today in UTC, Dec 31). */
  periodEnd: string;
  /** True once the year is over (then `periodEnd` is Dec 31). */
  isYearComplete: boolean;
  /** `'viewer'` is reserved for v1.1 OAuth. */
  dataScope: DataScope;

  profile: {
    /** Canonical case, as returned by GitHub. */
    login: string;
    name: string | null;
    /** Upstream URL. Clients load `/api/avatar/{login}` instead. */
    avatarUrl: string;
    profileUrl: string;
    /** ISO timestamp. */
    accountCreatedAt: string;
  };

  totals: {
    /** `contributionCalendar.totalContributions` (the headline number). */
    contributions: number;
    commits: number;
    /** Opened pull requests. */
    pullRequests: number;
    /** From search; clamped to `pullRequests` when that is smaller and > 0 (§3.3.4). */
    mergedPullRequests: number;
    reviews: number;
    issues: number;
    reposCreated: number;
    reposContributedTo: number;
    /** Private contributions (count only). */
    restricted: number;
    /** Days in the period with count > 0. */
    activeDays: number;
    /** `periodStart..periodEnd` inclusive. */
    elapsedDays: number;
  };

  calendar: {
    /** Index 0 = Jan 1; length = days in year; days after `periodEnd` are 0. */
    counts: number[];
    /** Same length as `counts`. */
    levels: CalendarLevel[];
    /** Always 12 entries, `month` 0 = January. */
    months: { month: number; total: number; activeDays: number }[];
    /** `share` = month total / calendar total. `null` if the calendar total is 0. */
    peakMonth: { month: number; total: number; share: number } | null;
    peakDay: { date: string; count: number } | null;
  };

  streaks: {
    longest: DateRange;
    /** The run ending on `periodEnd`, or on the day before if `periodEnd` has 0. */
    current: DateRange;
  };

  rhythm: {
    /** `[Sun..Sat]` totals. */
    byWeekday: number[];
    /** Monday–Friday total. */
    weekdayTotal: number;
    /** Saturday + Sunday total. */
    weekendTotal: number;
    /** 0..1 */
    weekendShare: number;
    /** 0..6, ties broken Monday-first. */
    busiestWeekday: number;
  };

  languages: {
    /** At most 4, sorted by share desc (ties: name asc). Empty when unknown. */
    top: LanguageShare[];
    otherShare: number;
    /** Languages with share ≥ 5%. */
    distinctCount: number;
  };

  topRepo: {
    nameWithOwner: string;
    url: string;
    stars: number;
    /** The user's commits to it this year. */
    commits: number;
    primaryLanguage: { name: string; color: string } | null;
  } | null;

  archetype: {
    id: ArchetypeId;
    /** Winning normalized score (≥ 1 for qualifiers, capped at 3; 1 for the fallbacks). */
    score: number;
    runnerUp: ArchetypeId | null;
    /** Inputs used (shown in the "why this badge?" tooltip). */
    signals: Record<string, number>;
  };

  flags: {
    /** `totals.contributions < 10`. */
    lowActivity: boolean;
    /** `totals.restricted > 0`. */
    hasRestricted: boolean;
    /** `lowActivity && !hasAnyRestrictedContributions`. */
    privateContribsLikelyHidden: boolean;
  };
}
