/**
 * Cache store selection (plan §1.2 step 3, §8.1).
 *
 * `getCacheStore()` returns a process-wide `RedisStore` when Upstash credentials are
 * present (either env name pair), otherwise a `MemoryStore`, logging one line on the
 * fallback. `getRedis()` exposes the same client for the rate limiter.
 */
import 'server-only';
import type { Redis } from '@upstash/redis';
import type { CacheStore } from '../contracts';
import { serverLog, type Logger } from '../log';
import { MemoryStore } from './memory';
import { createRedisClient, redisConfigFromEnv, RedisStore, type RedisEnv } from './redis';

export { MemoryStore, type MemoryStoreOptions } from './memory';
export { RedisStore, redisConfigFromEnv, type RedisConfig, type RedisEnv } from './redis';

export interface CacheBackend {
  store: CacheStore;
  /** The Upstash client behind `store`, or `null` for the memory fallback. */
  redis: Redis | null;
}

/** Builds the backend for `env`. Logs once when falling back to memory. */
export function createCacheBackend(
  env: RedisEnv = process.env as RedisEnv,
  log: Logger = serverLog,
): CacheBackend {
  const config = redisConfigFromEnv(env);
  if (config) {
    const redis = createRedisClient(config);
    log('info', 'cache_store', { kind: 'redis', from: config.from });
    return { store: new RedisStore(redis), redis };
  }
  log('warn', 'cache_store', {
    kind: 'memory',
    reason: 'no UPSTASH_REDIS_REST_* or KV_REST_API_* credentials; per-instance cache only',
  });
  return { store: new MemoryStore(), redis: null };
}

let backend: CacheBackend | null = null;

function shared(): CacheBackend {
  backend ??= createCacheBackend();
  return backend;
}

/** The process-wide cache store. */
export function getCacheStore(): CacheStore {
  return shared().store;
}

/** The process-wide Upstash client, or `null` when running on the memory fallback. */
export function getRedis(): Redis | null {
  return shared().redis;
}

/** Cache key for a login's stats in the given edition year (plan §1.2 step 2). */
export function wrappedCacheKey(year: number, login: string): string {
  return `wrapped:${year}:${login.toLowerCase()}`;
}

/** Cross-instance single-flight lock key for a cache key. */
export function lockKey(cacheKey: string): string {
  return `lock:${cacheKey}`;
}
