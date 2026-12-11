/**
 * `WrappedService`: the server pipeline behind the page, the JSON API and the cron
 * (plan §1.2):
 *
 * ```
 * validate → cache (fresh / stale / negative) → per-IP limit (misses only)
 *          → single-flight → data source → compute → validate → cache
 * ```
 *
 * Cache entries live at `wrapped:{year}:{login lowercased}`:
 * - `{ kind: 'stats', stats }`, kept for the hard TTL. Fresh while
 *   `now − stats.generatedAt < freshSeconds`; afterwards (or once the year is complete
 *   for an entry computed before year end) it is **stale**: served immediately while
 *   one background refresh runs via `after()`.
 * - `{ kind: 'negative', code, at }` for `NOT_FOUND` (1 h, `NEGATIVE_TTL_SECONDS`) and
 *   `IS_ORGANIZATION` (24 h).
 * Reads are validated with the Zod schema: anything invalid, from another year, with
 * an old `schemaVersion` or a non-public scope counts as a miss.
 *
 * Transient failures (`RATE_LIMITED`, `UPSTREAM_*`) are never cached. When a stale
 * entry exists it keeps being served (the refresh failed in the background); without
 * one the error is returned.
 */
import 'server-only';
import { after } from 'next/server';
import { z } from 'zod';
import {
  NEGATIVE_ORG_TTL_SECONDS,
  NEGATIVE_TTL_SECONDS,
  TARGET_YEAR,
  WRAPPED_FRESH_TTL_SECONDS,
  WRAPPED_HARD_TTL_SECONDS,
} from '@/config/app';
import { withYear, type CacheTtl, type YearHelpers } from '@/config/year';
import { computeWrappedStats } from '@/core/compute';
import { isWrappedError, WrappedError } from '@/core/errors';
import { safeParseWrappedStats } from '@/core/schema';
import type { WrappedStats } from '@/core/types';
import { isValidLogin } from '@/core/username';
import { getCacheStore, wrappedCacheKey } from './cache/index';
import { SingleFlight, type SingleFlightOptions } from './cache/single-flight';
import type { CacheStore } from './contracts';
import { getDataBinding, type DataBinding } from './data-source';
import { BUSY_RETRY_AFTER, isFeaturedLogin, killSwitchesFromEnv } from './kill-switches';
import { serverLog, type Logger } from './log';
import { getRateLimiter, type RateLimiter } from './ratelimit';

// ── Results ─────────────────────────────────────────────────────────────

/**
 * Where a result came from:
 * - `fresh` / `stale`: cache hit (`stale` also scheduled a background refresh);
 * - `negative`: cached `NOT_FOUND` / `IS_ORGANIZATION`;
 * - `miss`: fetched (or waited for another instance's fetch) during this call;
 * - `bypass`: answered without the cache (invalid login, per-IP limit).
 */
export type CacheStatus = 'fresh' | 'stale' | 'negative' | 'miss' | 'bypass';

export type WrappedResult =
  | {
      ok: true;
      /** Canonical case from GitHub (`stats.profile.login`): redirect when it differs. */
      login: string;
      stats: WrappedStats;
      cache: Extract<CacheStatus, 'fresh' | 'stale' | 'miss'>;
    }
  | {
      ok: false;
      /** The requested login, unchanged. */
      login: string;
      error: WrappedError;
      cache: Extract<CacheStatus, 'negative' | 'miss' | 'bypass'>;
      /** Refused by the `FEATURED_ONLY` kill switch (`error` is a `RATE_LIMITED`). */
      busy?: true;
    };

// ── Cache entries ───────────────────────────────────────────────────────

const NEGATIVE_CODES = ['NOT_FOUND', 'IS_ORGANIZATION'] as const;
type NegativeCode = (typeof NEGATIVE_CODES)[number];

export type CacheEntry =
  { kind: 'stats'; stats: WrappedStats } | { kind: 'negative'; code: NegativeCode; at: string };

const NegativeEntrySchema = z.object({
  kind: z.literal('negative'),
  code: z.enum(NEGATIVE_CODES),
  at: z.iso.datetime({ offset: true }),
});

/** Validates a raw cache value. Returns `null` (a miss) for anything unusable. */
export function parseCacheEntry(value: unknown, year: number): CacheEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === 'stats') {
    const stats = safeParseWrappedStats((value as { stats?: unknown }).stats);
    if (!stats || stats.year !== year || stats.dataScope !== 'public') return null;
    return { kind: 'stats', stats };
  }
  if (kind === 'negative') {
    const parsed = NegativeEntrySchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  }
  return null;
}

function isNegativeCode(code: string): code is NegativeCode {
  return (NEGATIVE_CODES as readonly string[]).includes(code);
}

// ── TTLs ────────────────────────────────────────────────────────────────

export interface TtlConfig {
  /** In-progress year: served as fresh for this long. */
  freshSeconds: number;
  /** In-progress year: kept (and served stale) for this long. */
  hardSeconds: number;
  /** `NOT_FOUND` negative cache. */
  negativeSeconds: number;
  /** `IS_ORGANIZATION` negative cache. */
  negativeOrgSeconds: number;
}

export const DEFAULT_TTL: Readonly<TtlConfig> = Object.freeze({
  freshSeconds: WRAPPED_FRESH_TTL_SECONDS,
  hardSeconds: WRAPPED_HARD_TTL_SECONDS,
  negativeSeconds: NEGATIVE_TTL_SECONDS,
  negativeOrgSeconds: NEGATIVE_ORG_TTL_SECONDS,
});

export interface TtlEnv {
  WRAPPED_FRESH_TTL_SECONDS?: string | undefined;
  WRAPPED_HARD_TTL_SECONDS?: string | undefined;
  NEGATIVE_TTL_SECONDS?: string | undefined;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** TTLs from env (§8.1), falling back to the `src/config/app.ts` defaults. */
export function ttlConfigFromEnv(env: TtlEnv = process.env as TtlEnv): TtlConfig {
  const hardSeconds = positiveInt(env.WRAPPED_HARD_TTL_SECONDS, DEFAULT_TTL.hardSeconds);
  return {
    // A fresh window longer than the entry's lifetime makes no sense.
    freshSeconds: Math.min(
      positiveInt(env.WRAPPED_FRESH_TTL_SECONDS, DEFAULT_TTL.freshSeconds),
      hardSeconds,
    ),
    hardSeconds,
    negativeSeconds: positiveInt(env.NEGATIVE_TTL_SECONDS, DEFAULT_TTL.negativeSeconds),
    negativeOrgSeconds: DEFAULT_TTL.negativeOrgSeconds,
  };
}

// ── Service ─────────────────────────────────────────────────────────────

/** Overall time budget for one lookup's upstream work (fits the routes' `maxDuration`). */
export const FETCH_BUDGET_MS = 12_000;
/** Don't schedule another background refresh of the same key within this window. */
const REFRESH_DEDUPE_MS = 60_000;

export type Schedule = (task: () => Promise<void>) => void;

export interface WrappedServiceOptions {
  store: CacheStore;
  /** The data source + tokens, or a lazy getter (built on first miss). */
  data: DataBinding | (() => Promise<DataBinding>);
  /** Per-IP limiter for misses. `null`/absent = no limit. */
  limiter?: RateLimiter | null;
  /** Runs background refreshes. Default: `after()` from `next/server`. */
  schedule?: Schedule;
  log?: Logger;
  ttl?: Partial<TtlConfig>;
  /** Edition year. Default `TARGET_YEAR`. */
  year?: number;
  fetchBudgetMs?: number;
  /** Builds the budget signal (tests). Default `AbortSignal.timeout`. */
  timeoutSignal?: (ms: number) => AbortSignal;
  flight?: SingleFlightOptions;
  /** Default `now` when a call passes none. */
  clock?: () => Date;
}

export interface GetOptions {
  now?: Date;
  /** The caller's IP, for the per-IP limit on misses. Never logged or stored. */
  clientIp?: string | null;
}

export interface RefreshOptions {
  now?: Date;
}

export class WrappedService {
  readonly year: number;

  private readonly store: CacheStore;
  private readonly data: () => Promise<DataBinding>;
  private readonly limiter: RateLimiter | null;
  private readonly schedule: Schedule;
  private readonly log: Logger;
  private readonly ttl: TtlConfig;
  private readonly years: YearHelpers;
  private readonly fetchBudgetMs: number;
  private readonly timeoutSignal: (ms: number) => AbortSignal;
  private readonly flight: SingleFlight;
  private readonly clock: () => Date;
  /** Cache key → monotonic ms when its background refresh was scheduled. */
  private readonly refreshScheduled = new Map<string, number>();

  constructor(options: WrappedServiceOptions) {
    this.store = options.store;
    const data = options.data;
    this.data = typeof data === 'function' ? data : () => Promise.resolve(data);
    this.limiter = options.limiter ?? null;
    this.schedule = options.schedule ?? scheduleAfterResponse;
    this.log = options.log ?? serverLog;
    this.ttl = { ...DEFAULT_TTL, ...options.ttl };
    this.year = options.year ?? TARGET_YEAR;
    this.years = withYear(this.year);
    this.fetchBudgetMs = options.fetchBudgetMs ?? FETCH_BUDGET_MS;
    this.timeoutSignal = options.timeoutSignal ?? ((ms) => AbortSignal.timeout(ms));
    this.flight = new SingleFlight(this.store, { log: this.log, ...options.flight });
    this.clock = options.clock ?? (() => new Date());
  }

  /** Stats for `login` (any case), following the §1.2 lifecycle. Never throws. */
  async get(login: string, options: GetOptions = {}): Promise<WrappedResult> {
    const now = options.now ?? this.clock();
    if (!isValidLogin(login)) {
      return { ok: false, login, error: new WrappedError('INVALID_USERNAME'), cache: 'bypass' };
    }

    const key = wrappedCacheKey(this.year, login);
    const entry = await this.read(key);
    // `FEATURED_ONLY` kill switch (plan §10.5): cached profiles are still served (stale
    // ones without a background refresh unless featured); uncached ones never reach GitHub.
    const featuredOnly = killSwitchesFromEnv().featuredOnly && !isFeaturedLogin(login);
    if (entry) {
      const result = this.fromEntry(entry, login, now);
      if (result.cache === 'stale' && !featuredOnly) this.scheduleRefresh(login, key, now);
      return result;
    }
    if (featuredOnly) {
      return {
        ok: false,
        login,
        error: new WrappedError('RATE_LIMITED', {
          message: 'featured-only mode',
          retryAfter: BUSY_RETRY_AFTER,
        }),
        cache: 'bypass',
        busy: true,
      };
    }

    if (options.clientIp && this.limiter) {
      const verdict = await this.limiter.limit(options.clientIp);
      if (!verdict.success) {
        this.log('warn', 'ratelimit_uncached', { login, retryAfter: verdict.retryAfter });
        return {
          ok: false,
          login,
          error: new WrappedError('RATE_LIMITED', {
            message: 'too many uncached lookups from this client',
            retryAfter: verdict.retryAfter,
          }),
          cache: 'bypass',
        };
      }
    }

    return this.flight.share(`fill:${key}`, () => this.fillOnMiss(login, key, now));
  }

  /**
   * Re-fetches `login` regardless of freshness (daily warm cron). Resolves `null` when
   * another instance already holds the refresh lock. A transient failure leaves the
   * existing entry in place.
   */
  async refresh(login: string, options: RefreshOptions = {}): Promise<WrappedResult | null> {
    const now = options.now ?? this.clock();
    if (!isValidLogin(login)) {
      return { ok: false, login, error: new WrappedError('INVALID_USERNAME'), cache: 'bypass' };
    }
    const key = wrappedCacheKey(this.year, login);
    return this.flight.share(`refresh:${key}`, () =>
      this.flight.withLock(
        key,
        () => this.fill(login, key, now, this.timeoutSignal(this.fetchBudgetMs)),
        async () => null,
      ),
    );
  }

  /** Whether a cached stats entry is still fresh at `now`. */
  isFresh(stats: WrappedStats, now: Date): boolean {
    const ttl = this.ttlFor(now);
    // Computed before year end but the year is now complete: recompute the full year.
    if (ttl.status === 'complete' && !stats.isYearComplete) return false;
    const ageMs = now.getTime() - Date.parse(stats.generatedAt);
    return ageMs < ttl.freshSeconds * 1_000;
  }

  // ── Internals ──

  private ttlFor(now: Date): CacheTtl {
    return this.years.cacheTtl(now, {
      freshSeconds: this.ttl.freshSeconds,
      hardSeconds: this.ttl.hardSeconds,
    });
  }

  private fromEntry(entry: CacheEntry, login: string, now: Date): WrappedResult {
    if (entry.kind === 'negative') {
      return { ok: false, login, error: new WrappedError(entry.code), cache: 'negative' };
    }
    return {
      ok: true,
      login: entry.stats.profile.login,
      stats: entry.stats,
      cache: this.isFresh(entry.stats, now) ? 'fresh' : 'stale',
    };
  }

  private async fillOnMiss(login: string, key: string, now: Date): Promise<WrappedResult> {
    const signal = this.timeoutSignal(this.fetchBudgetMs);
    return this.flight.withLock(
      key,
      () => this.fill(login, key, now, signal),
      async () => {
        // Another instance is fetching: wait for its write, then fall through.
        const found = await this.flight.poll(async () => {
          const entry = await this.read(key);
          return entry ? this.fromEntry(entry, login, now) : null;
        }, signal);
        if (found) return found;
        this.log('warn', 'lock_wait_timeout', { login });
        return this.fill(login, key, now, signal);
      },
    );
  }

  private scheduleRefresh(login: string, key: string, now: Date): void {
    const t = performance.now();
    const last = this.refreshScheduled.get(key);
    if (last !== undefined && t - last < REFRESH_DEDUPE_MS) return;
    this.refreshScheduled.set(key, t);

    this.schedule(async () => {
      try {
        const result = await this.refresh(login, { now });
        if (result && !result.ok) {
          this.log('warn', 'stale_refresh_failed', { login, code: result.error.code });
        }
      } catch (e) {
        this.log('error', 'stale_refresh_crashed', { login, error: e });
      } finally {
        this.refreshScheduled.delete(key);
      }
    });
  }

  /** Fetch → compute → validate → write. Never throws. */
  private async fill(
    login: string,
    key: string,
    now: Date,
    signal: AbortSignal,
  ): Promise<WrappedResult> {
    const started = performance.now();
    let stats: WrappedStats;
    let sourceKind: string | undefined;
    try {
      const { source, tokens } = await this.data();
      sourceKind = source.kind;
      signal.throwIfAborted(); // e.g. the budget ran out while waiting on another instance
      const raw = await source.fetchRaw(login, this.year, tokens, { now, signal });
      // v1 is public-only; viewer-scoped results (v1.1) must never reach this shared key.
      const computed = computeWrappedStats(raw, { year: this.year, now, scope: 'public' });
      const valid = safeParseWrappedStats(computed);
      if (!valid) {
        throw new WrappedError('UPSTREAM_ERROR', { message: 'computed stats failed the schema' });
      }
      stats = valid;
    } catch (e) {
      const error = this.toWrappedError(e, signal, login);
      if (isNegativeCode(error.code)) {
        const ttlSec =
          error.code === 'IS_ORGANIZATION' ? this.ttl.negativeOrgSeconds : this.ttl.negativeSeconds;
        await this.write(
          key,
          { kind: 'negative', code: error.code, at: now.toISOString() },
          ttlSec,
        );
      }
      this.log(isNegativeCode(error.code) ? 'info' : 'warn', 'wrapped_fetch', {
        login,
        ok: false,
        code: error.code,
        source: sourceKind,
        ms: Math.round(performance.now() - started),
      });
      return { ok: false, login, error, cache: 'miss' };
    }

    await this.write(key, { kind: 'stats', stats }, this.ttlFor(now).hardSeconds);
    this.log('info', 'wrapped_fetch', {
      login,
      ok: true,
      source: sourceKind,
      ms: Math.round(performance.now() - started),
    });
    return { ok: true, login: stats.profile.login, stats, cache: 'miss' };
  }

  private toWrappedError(e: unknown, signal: AbortSignal, login: string): WrappedError {
    if (isWrappedError(e)) return e;
    if (signal.aborted || isAbortError(e)) {
      return new WrappedError('UPSTREAM_TIMEOUT', {
        message: 'lookup exceeded its time budget',
        cause: e,
      });
    }
    this.log('error', 'wrapped_unexpected_error', { login, error: e });
    return new WrappedError('UPSTREAM_ERROR', { cause: e });
  }

  private async read(key: string): Promise<CacheEntry | null> {
    try {
      return parseCacheEntry(await this.store.get(key), this.year);
    } catch (e) {
      this.log('warn', 'cache_read_failed', { key, error: e });
      return null;
    }
  }

  private async write(key: string, entry: CacheEntry, ttlSec: number): Promise<void> {
    try {
      await this.store.set(key, entry, ttlSec);
    } catch (e) {
      this.log('warn', 'cache_write_failed', { key, error: e });
    }
  }
}

function isAbortError(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError');
}

/**
 * Runs `task` after the response via `after()`. Outside a request scope (scripts,
 * tests), `after` throws, so the task runs right away instead.
 */
export const scheduleAfterResponse: Schedule = (task) => {
  try {
    after(task);
  } catch {
    void task();
  }
};

let shared: WrappedService | null = null;

/** The process-wide service: env-selected store, data source, limiter and TTLs. */
export function getWrappedService(): WrappedService {
  shared ??= new WrappedService({
    store: getCacheStore(),
    data: getDataBinding,
    limiter: getRateLimiter(),
    ttl: ttlConfigFromEnv(),
  });
  return shared;
}
