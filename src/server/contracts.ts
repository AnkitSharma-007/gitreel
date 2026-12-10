/**
 * Server-side interfaces (plan §1.4–1.5, §1.2).
 *
 * FROZEN CONTRACT (owner P02). Implemented by P04 (live source, token pool) and
 * P05 (cache stores, service).
 */
import 'server-only';
import type { RawWrappedResponse } from '@/core/raw';
import type { DataScope } from '@/core/types';

export type { DataScope };

// ── Tokens ──────────────────────────────────────────────────────────────

/** Rate-limit state after a successful call (from the query's `rateLimit` field). */
export interface RateMeta {
  readonly ok: true;
  remaining: number;
  /** ISO 8601 */
  resetAt: string;
  cost?: number;
  limit?: number;
}

/**
 * Why a call with a token failed. The pool updates the token's health from it:
 * - `unauthorized` (401): disable the token (an App source may re-mint instead);
 * - `rate-limited` (403/429 primary or secondary limit): cool down for
 *   `retryAfterSeconds`, or 60 s when absent;
 * - `timeout` / `upstream` (5xx, network): no health change beyond `rate`, if known.
 */
export interface TokenFailure {
  readonly ok: false;
  reason: 'unauthorized' | 'rate-limited' | 'timeout' | 'upstream';
  /** HTTP status, when there was a response. */
  status?: number;
  /** From the `retry-after` header, in seconds. */
  retryAfterSeconds?: number;
  /** From `x-ratelimit-remaining` / `x-ratelimit-reset`, when present. */
  rate?: { remaining: number; resetAt: string };
}

export type TokenOutcome = RateMeta | TokenFailure;

/** One checked-out token. `release` must be called exactly once. */
export interface TokenLease {
  /** The secret. Never log it; log `label` (and at most the last 4 chars) instead. */
  readonly token: string;
  /** Stable, non-secret source label, e.g. `pat#1` or `app`. */
  readonly label: string;
  release(outcome: TokenOutcome): void;
}

export interface AcquireOptions {
  /** Source labels to skip, e.g. the one that just failed (retry on a different token). */
  exclude?: readonly string[];
}

export interface TokenProvider {
  /** `'public'` for the v1 pool; `'viewer'` for v1.1 OAuth session tokens. */
  readonly scope: DataScope;
  /**
   * Checks out the next healthy token. Rejects with `WrappedError('RATE_LIMITED')`
   * (with `retryAfter`) when every token is unhealthy.
   */
  acquire(options?: AcquireOptions): Promise<TokenLease>;
}

/** One token identity inside the pool: a fine-grained PAT, or the GitHub App. */
export interface TokenSource {
  /** Stable, non-secret label, e.g. `pat#1` or `app`. */
  readonly label: string;
  /** Returns a usable token (an App source mints and caches installation tokens). */
  getToken(now: Date): Promise<string>;
  /** Drops any cached token so the next `getToken` re-mints (App source after a 401). */
  invalidate?(): void;
}

// ── Data source ─────────────────────────────────────────────────────────

export interface FetchRawOptions {
  /** Decides the query window (`queryWindow(now)`). Defaults to the current time. */
  now?: Date;
  signal?: AbortSignal;
}

export interface WrappedDataSource {
  readonly kind: 'live' | 'fixtures';
  /**
   * Fetches the raw Wrapped response for a **valid** login (callers validate first).
   * Resolves only when `owner` is a `User`. Otherwise rejects with a `WrappedError`:
   * `NOT_FOUND` (owner null), `IS_ORGANIZATION`, `RATE_LIMITED` (with `retryAfter`),
   * `UPSTREAM_TIMEOUT` or `UPSTREAM_ERROR`. Retries (if any) happen inside the source.
   */
  fetchRaw(
    login: string,
    year: number,
    tokens: TokenProvider,
    options?: FetchRawOptions,
  ): Promise<RawWrappedResponse>;
}

// ── Cache ───────────────────────────────────────────────────────────────

/**
 * Key-value store with TTLs: Upstash Redis in production, an in-memory LRU otherwise.
 * Values are JSON-serializable. Reads return `unknown` on purpose: validate them
 * (e.g. `safeParseWrappedStats`) before use.
 */
export interface CacheStore {
  readonly kind: 'redis' | 'memory';
  /** The stored value, or `null` when missing or expired. */
  get(key: string): Promise<unknown>;
  /** Stores `value` for `ttlSec` seconds (`SET key value EX ttlSec`). */
  set(key: string, value: unknown, ttlSec: number): Promise<void>;
  /** `SET key value NX PX ttlMs`: true if the key was set (lock acquired). */
  setNX(key: string, value: string, ttlMs: number): Promise<boolean>;
  del(key: string): Promise<void>;
  /** Deletes `key` only if it still holds `expected` (lock release). True if deleted. */
  compareAndDelete(key: string, expected: string): Promise<boolean>;
}
