/**
 * Shared helpers of the copy system: number/date formatters and the `CopyContext`
 * every template receives. Internal to `src/core/copy` (not a frozen contract).
 *
 * Formatting is deliberately locale-fixed (en-US grouping, English month names) so
 * story, video and OG render byte-identical strings on every device.
 */
import type { WrappedStats } from '@/core/types';

import type { CopyOptions, CopySceneId, SlotName } from './types';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** `1284` → `"1,284"`. */
export function formatNumber(n: number): string {
  return NUMBER.format(Math.round(n));
}

/** `count(1, 'day')` → `"1 day"`, `count(41, 'day')` → `"41 days"`. */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${formatNumber(n)} ${plural(n, one, many)}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return Math.round(n) === 1 ? one : many;
}

/**
 * Indefinite article for a spoken number: `"an"` for 8, 11, 18, 80–89, 800–899,
 * 8,000, 11,000, 18,000 …, otherwise `"a"`. Looks at the leading thousands group.
 */
export function indefinite(n: number): 'a' | 'an' {
  let lead = Math.abs(Math.round(n));
  while (lead >= 1000) lead = Math.floor(lead / 1000);
  return String(lead).startsWith('8') || lead === 11 || lead === 18 ? 'an' : 'a';
}

/** `aNumber(18, '-day streak')` → `"an 18-day streak"`; `capitalize` → `"An 18-day …"`. */
export function aNumber(n: number, suffix: string, capitalize = false): string {
  const a = indefinite(n);
  return `${capitalize ? a.charAt(0).toUpperCase() + a.slice(1) : a} ${formatNumber(n)}${suffix}`;
}

/** Share in [0, 1] → `"42%"`. Non-zero shares below 0.5% read `"<1%"`. */
export function formatPercent(share: number): string {
  if (share > 0 && share < 0.005) return '<1%';
  return `${Math.round(share * 100)}%`;
}

/** Month index 0–11 → `"March"`. */
export function monthName(month: number): string {
  return MONTHS[month] ?? 'January';
}

/** `'YYYY-MM-DD'` → `"Mar 14"` (UTC calendar date, no year). */
export function formatShortDate(date: string): string {
  const [, m = 1, d = 1] = date.slice(0, 10).split('-').map(Number);
  return `${monthName(m - 1).slice(0, 3)} ${d}`;
}

/** `start..end` → `"Mar 3 – Apr 12"`, or a single date when they are equal. */
export function formatRange(start: string, end: string): string {
  return start === end
    ? formatShortDate(start)
    : `${formatShortDate(start)} – ${formatShortDate(end)}`;
}

/** Length in Unicode code points (what `SLOT_BUDGETS` counts). */
export function textLength(s: string): number {
  return [...s].length;
}

/** Cut to `max` code points, ending in `…` when cut. */
export function truncate(s: string, max: number): string {
  const chars = [...s.trim()];
  if (chars.length <= max) return chars.join('');
  return `${chars
    .slice(0, Math.max(0, max - 1))
    .join('')
    .trimEnd()}…`;
}

/** `https://gitreel.vercel.app/` → `gitreel.vercel.app`. */
export function siteHostFromUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  }
}

/** `#{APP_NAME}{year}` with anything but letters and digits removed. */
export function hashtag(appName: string, year: number): string {
  return `#${appName.replace(/[^\p{L}\p{N}]/gu, '')}${year}`;
}

/** Languages that are configuration/markup rather than code (roast fodder). */
export const CONFIG_LANGUAGES: ReadonlySet<string> = new Set([
  'YAML',
  'JSON',
  'TOML',
  'HCL',
  'Dockerfile',
  'Makefile',
  'Nix',
  'Jsonnet',
  'Markdown',
  'XML',
  'INI',
  'CMake',
  'Starlark',
]);

/** Display truncation limits for user-controlled strings. */
export const LIMITS = { displayName: 40, language: 28, repo: 64 } as const;

/** Precomputed values every template reads. All text is already formatted. */
export interface CopyContext {
  readonly stats: WrappedStats;
  readonly year: number;
  readonly appName: string;
  readonly siteHost: string;
  readonly login: string;
  /** `@login` */
  readonly handle: string;
  /** `profile.name` (or the login), truncated. */
  readonly displayName: string;
  readonly yearLabel: string;
  readonly n: {
    readonly contributions: number;
    readonly commits: number;
    readonly pullRequests: number;
    readonly merged: number;
    readonly reviews: number;
    readonly issues: number;
    readonly activeDays: number;
    readonly elapsedDays: number;
    readonly longest: number;
    readonly current: number;
    readonly languages: number;
  };
  /** The same numbers, formatted (`"1,284"`). */
  readonly f: { readonly [K in keyof CopyContext['n']]: string };
  /** Rounded weekend share in whole percent, and its complement. */
  readonly weekendPct: number;
  readonly weekdayPct: number;
  readonly activePct: string;
  readonly peakMonth: {
    readonly name: string;
    readonly pct: string;
    readonly share: number;
  } | null;
  readonly peakDay: { readonly date: string; readonly count: number } | null;
  readonly longestRange: string | null;
  readonly topLanguage: {
    readonly name: string;
    readonly pct: string;
    readonly share: number;
  } | null;
  readonly secondLanguage: string | null;
  readonly lastLanguage: string | null;
  readonly topRepo: {
    readonly name: string;
    readonly commits: number;
    readonly stars: number;
  } | null;
}

export function buildContext(
  stats: WrappedStats,
  yearLabel: string,
  opts: CopyOptions,
): CopyContext {
  const t = stats.totals;
  const n = {
    contributions: t.contributions,
    commits: t.commits,
    pullRequests: t.pullRequests,
    merged: t.mergedPullRequests,
    reviews: t.reviews,
    issues: t.issues,
    activeDays: t.activeDays,
    elapsedDays: t.elapsedDays,
    longest: stats.streaks.longest.length,
    current: stats.streaks.current.length,
    languages: stats.languages.distinctCount,
  };
  const f = Object.fromEntries(
    Object.entries(n).map(([k, v]) => [k, formatNumber(v)]),
  ) as CopyContext['f'];
  const weekendPct = Math.round(stats.rhythm.weekendShare * 100);
  const top = stats.languages.top;
  const lang = (i: number) => {
    const l = top[i];
    return l ? truncate(l.name, LIMITS.language) : null;
  };
  const { longest } = stats.streaks;

  return {
    stats,
    year: opts.year,
    appName: opts.appName,
    siteHost: opts.siteHost,
    login: stats.profile.login,
    handle: `@${stats.profile.login}`,
    displayName: truncate(stats.profile.name ?? stats.profile.login, LIMITS.displayName),
    yearLabel,
    n,
    f,
    weekendPct,
    weekdayPct: 100 - weekendPct,
    activePct: formatPercent(t.activeDays / Math.max(1, t.elapsedDays)),
    peakMonth: stats.calendar.peakMonth
      ? {
          name: monthName(stats.calendar.peakMonth.month),
          pct: formatPercent(stats.calendar.peakMonth.share),
          share: stats.calendar.peakMonth.share,
        }
      : null,
    peakDay: stats.calendar.peakDay
      ? { date: formatShortDate(stats.calendar.peakDay.date), count: stats.calendar.peakDay.count }
      : null,
    longestRange:
      longest.length > 0 && longest.start && longest.end
        ? formatRange(longest.start, longest.end)
        : null,
    topLanguage: top[0]
      ? { name: lang(0)!, pct: formatPercent(top[0].share), share: top[0].share }
      : null,
    secondLanguage: lang(1),
    lastLanguage: top.length > 1 ? lang(top.length - 1) : null,
    topRepo: stats.topRepo
      ? {
          name: truncate(stats.topRepo.nameWithOwner, LIMITS.repo),
          commits: stats.topRepo.commits,
          stars: stats.topRepo.stars,
        }
      : null,
  };
}

/** One slot's text: a single string, or up to 3 variants picked by the variant index. */
export type Variants = string | readonly string[];

export type SceneTemplate<S extends CopySceneId> = (ctx: CopyContext) => {
  readonly [K in SlotName<S>]: Variants;
};

export type ToneTemplates = { readonly [S in CopySceneId]: SceneTemplate<S> };
