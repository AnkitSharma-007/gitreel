/**
 * Per-IP rate limit for **uncached** lookups only (plan §1.2 step 5, §10.4).
 *
 * A sliding window of `RATE_LIMIT_UNCACHED_PER_MIN` (default 20) misses per minute per
 * client, via `@upstash/ratelimit` on the shared Redis. Without Redis it is a no-op
 * (`getRateLimiter()` returns `null`): a per-instance memory limit would only give a
 * false sense of protection.
 *
 * Privacy: the limiter key is a truncated SHA-256 of the IP, never the IP itself, and
 * the IP is never logged. The limiter fails open: if Redis errors or is slow, the
 * request goes through (the GitHub token pool is the hard backstop).
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { Ratelimit } from '@upstash/ratelimit';
import type { Redis } from '@upstash/redis';
import { RATE_LIMIT_UNCACHED_PER_MIN } from '@/config/app';
import { getRedis } from './cache/index';
import { serverLog, type Logger } from './log';

export interface RateLimitVerdict {
  success: boolean;
  /** Whole seconds until the window frees up (0 when `success`). */
  retryAfter: number;
}

export interface RateLimiter {
  /** Counts one uncached lookup for `clientIp`. */
  limit(clientIp: string): Promise<RateLimitVerdict>;
}

/** What `RateLimiter` needs from `@upstash/ratelimit` (tests pass a fake). */
export interface SlidingWindowBackend {
  limit(identifier: string): Promise<{ success: boolean; reset: number }>;
}

export interface RateLimiterOptions {
  log?: Logger;
  /** Epoch ms (tests). Default `Date.now`. */
  clock?: () => number;
}

export const RATE_LIMIT_PREFIX = 'ratelimit:uncached';
/** Upstash call budget; past it the request is let through. */
export const RATE_LIMIT_TIMEOUT_MS = 1_000;

/** Wraps a sliding-window backend: hashes the IP, converts `reset`, fails open. */
export function createRateLimiter(
  backend: SlidingWindowBackend,
  options: RateLimiterOptions = {},
): RateLimiter {
  const log = options.log ?? serverLog;
  const clock = options.clock ?? Date.now;
  return {
    async limit(clientIp) {
      try {
        const r = await backend.limit(hashClientIp(clientIp));
        if (r.success) return { success: true, retryAfter: 0 };
        return { success: false, retryAfter: Math.max(1, Math.ceil((r.reset - clock()) / 1_000)) };
      } catch (e) {
        log('warn', 'ratelimit_unavailable', { error: e });
        return { success: true, retryAfter: 0 };
      }
    },
  };
}

/** Builds the Upstash sliding-window limiter on `redis`. */
export function createUpstashRateLimiter(
  redis: Redis,
  perMinute: number,
  options: RateLimiterOptions = {},
): RateLimiter {
  const backend = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(perMinute, '1 m'),
    prefix: RATE_LIMIT_PREFIX,
    analytics: false,
    timeout: RATE_LIMIT_TIMEOUT_MS,
  });
  return createRateLimiter(backend, options);
}

/** `RATE_LIMIT_UNCACHED_PER_MIN` when it is a positive integer, else the config default. */
export function rateLimitPerMinuteFromEnv(
  raw: string | undefined = process.env.RATE_LIMIT_UNCACHED_PER_MIN,
): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== '' && Number.isInteger(n) && n > 0
    ? n
    : RATE_LIMIT_UNCACHED_PER_MIN;
}

let shared: RateLimiter | null | undefined;

/** The process-wide limiter, or `null` without Redis (no-op). */
export function getRateLimiter(): RateLimiter | null {
  if (shared === undefined) {
    const redis = getRedis();
    shared = redis ? createUpstashRateLimiter(redis, rateLimitPerMinuteFromEnv()) : null;
  }
  return shared;
}

/** Non-reversible limiter identifier for an IP (16 hex chars of SHA-256). */
export function hashClientIp(ip: string): string {
  return createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

/**
 * The client IP from proxy headers: the first `x-forwarded-for` entry, then
 * `x-real-ip`. On Vercel the platform sets both. Returns `null` when absent.
 */
export function clientIpFrom(headers: Pick<Headers, 'get'>): string | null {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;
  const real = headers.get('x-real-ip')?.trim();
  return real || null;
}
