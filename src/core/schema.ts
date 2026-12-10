/**
 * Zod mirror of `WrappedStats` (plan §3.2). Used to validate cache reads and API
 * payloads: anything that fails (including an old `schemaVersion`) is treated as a miss.
 *
 * FROZEN CONTRACT (owner P02). A compile-time check below keeps it identical to
 * `src/core/types.ts`.
 */
import { z } from 'zod';
import { ARCHETYPE_IDS, type WrappedStats } from './types';

const count = z.number().int().nonnegative();
const share = z.number().min(0).max(1);
const dateKey = z.iso.date();
const timestamp = z.iso.datetime({ offset: true });
const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const archetypeId = z.enum(ARCHETYPE_IDS);
const level = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);

const dateRange = z.object({
  length: count,
  start: dateKey.nullable(),
  end: dateKey.nullable(),
});

export const WrappedStatsSchema = z
  .object({
    schemaVersion: z.literal(1),
    year: z.number().int().min(1970).max(9999),
    generatedAt: timestamp,
    periodStart: dateKey,
    periodEnd: dateKey,
    isYearComplete: z.boolean(),
    dataScope: z.enum(['public', 'viewer']),

    profile: z.object({
      login: z.string().min(1).max(39),
      name: z.string().nullable(),
      avatarUrl: z.string().min(1),
      profileUrl: z.string().min(1),
      accountCreatedAt: timestamp,
    }),

    totals: z.object({
      contributions: count,
      commits: count,
      pullRequests: count,
      mergedPullRequests: count,
      reviews: count,
      issues: count,
      reposCreated: count,
      reposContributedTo: count,
      restricted: count,
      activeDays: count,
      elapsedDays: count,
    }),

    calendar: z.object({
      counts: z.array(count).min(365).max(366),
      levels: z.array(level).min(365).max(366),
      months: z
        .array(
          z.object({ month: z.number().int().min(0).max(11), total: count, activeDays: count }),
        )
        .length(12),
      peakMonth: z
        .object({ month: z.number().int().min(0).max(11), total: count, share })
        .nullable(),
      peakDay: z.object({ date: dateKey, count }).nullable(),
    }),

    streaks: z.object({ longest: dateRange, current: dateRange }),

    rhythm: z.object({
      byWeekday: z.array(count).length(7),
      weekdayTotal: count,
      weekendTotal: count,
      weekendShare: share,
      busiestWeekday: z.number().int().min(0).max(6),
    }),

    languages: z.object({
      top: z.array(z.object({ name: z.string().min(1), color: hexColor, share })).max(4),
      otherShare: share,
      distinctCount: count,
    }),

    topRepo: z
      .object({
        nameWithOwner: z.string().min(1),
        url: z.string().min(1),
        stars: count,
        commits: count,
        primaryLanguage: z.object({ name: z.string().min(1), color: hexColor }).nullable(),
      })
      .nullable(),

    archetype: z.object({
      id: archetypeId,
      score: z.number().nonnegative(),
      runnerUp: archetypeId.nullable(),
      signals: z.record(z.string(), z.number()),
    }),

    flags: z.object({
      lowActivity: z.boolean(),
      hasRestricted: z.boolean(),
      privateContribsLikelyHidden: z.boolean(),
    }),
  })
  .superRefine((s, ctx) => {
    const days = isLeap(s.year) ? 366 : 365;
    if (s.calendar.counts.length !== days) {
      ctx.addIssue({
        code: 'custom',
        path: ['calendar', 'counts'],
        message: `expected ${days} days`,
      });
    }
    if (s.calendar.levels.length !== s.calendar.counts.length) {
      ctx.addIssue({ code: 'custom', path: ['calendar', 'levels'], message: 'length ≠ counts' });
    }
    if (s.periodStart > s.periodEnd) {
      ctx.addIssue({ code: 'custom', path: ['periodStart'], message: 'after periodEnd' });
    }
  });

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** Throws a `ZodError` if `input` is not a valid `WrappedStats`. */
export function parseWrappedStats(input: unknown): WrappedStats {
  return WrappedStatsSchema.parse(input);
}

/** Non-throwing variant: `null` when invalid (e.g. a cache entry from an old schema). */
export function safeParseWrappedStats(input: unknown): WrappedStats | null {
  const r = WrappedStatsSchema.safeParse(input);
  return r.success ? r.data : null;
}

// ── Compile-time check: the schema's output type is exactly `WrappedStats`. ──
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const _schemaMatchesType: Equals<z.output<typeof WrappedStatsSchema>, WrappedStats> = true;
void _schemaMatchesType;
