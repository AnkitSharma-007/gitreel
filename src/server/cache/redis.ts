/**
 * `RedisStore`: `CacheStore` on Upstash Redis over its REST API (`@upstash/redis`).
 *
 * Credentials come from either name pair (Vercel's Upstash integration injects the
 * `KV_REST_API_*` names):
 * - `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (preferred when both are set);
 * - `KV_REST_API_URL` + `KV_REST_API_TOKEN`.
 *
 * Values are stored as JSON text with automatic deserialization off, so a read returns
 * exactly what was written. SDK telemetry is disabled.
 */
import 'server-only';
import { Redis } from '@upstash/redis';
import type { CacheStore } from '../contracts';

export interface RedisEnv {
  UPSTASH_REDIS_REST_URL?: string | undefined;
  UPSTASH_REDIS_REST_TOKEN?: string | undefined;
  KV_REST_API_URL?: string | undefined;
  KV_REST_API_TOKEN?: string | undefined;
}

export interface RedisConfig {
  url: string;
  /** Secret: never log it. */
  token: string;
  /** Which env pair supplied the config (safe to log). */
  from: 'UPSTASH_REDIS_REST' | 'KV_REST_API';
}

/** The Redis REST config from env, or `null` when neither pair is complete. */
export function redisConfigFromEnv(env: RedisEnv = process.env as RedisEnv): RedisConfig | null {
  const upstashUrl = env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (upstashUrl && upstashToken) {
    return { url: upstashUrl, token: upstashToken, from: 'UPSTASH_REDIS_REST' };
  }
  const kvUrl = env.KV_REST_API_URL?.trim();
  const kvToken = env.KV_REST_API_TOKEN?.trim();
  if (kvUrl && kvToken) return { url: kvUrl, token: kvToken, from: 'KV_REST_API' };
  return null;
}

export function createRedisClient(config: RedisConfig): Redis {
  return new Redis({
    url: config.url,
    token: config.token,
    automaticDeserialization: false,
    enableTelemetry: false,
  });
}

/** The subset of the Upstash client that `RedisStore` uses (tests pass a fake). */
export interface RedisCommands {
  get(key: string): Promise<unknown>;
  set(
    key: string,
    value: string,
    opts: { ex: number } | { nx: true; px: number },
  ): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
}

/** Deletes KEYS[1] only if it still holds ARGV[1]. Returns 1 if deleted, else 0. */
export const COMPARE_AND_DELETE_SCRIPT = `if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end`;

export class RedisStore implements CacheStore {
  readonly kind = 'redis' as const;

  constructor(private readonly redis: RedisCommands) {}

  async get(key: string): Promise<unknown> {
    const text = await this.redis.get(key);
    if (typeof text !== 'string') return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null; // not ours (or corrupt): a miss
    }
  }

  async set(key: string, value: unknown, ttlSec: number): Promise<void> {
    const ex = Math.ceil(ttlSec);
    if (!Number.isFinite(ex) || ex <= 0) {
      throw new RangeError(`RedisStore: TTL must be positive, got ${ttlSec} s for ${key}`);
    }
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError(`RedisStore: value for ${key} is not JSON`);
    await this.redis.set(key, json, { ex });
  }

  async setNX(key: string, value: string, ttlMs: number): Promise<boolean> {
    const px = Math.ceil(ttlMs);
    if (!Number.isFinite(px) || px <= 0) {
      throw new RangeError(`RedisStore: TTL must be positive, got ${ttlMs} ms for ${key}`);
    }
    const reply = await this.redis.set(key, JSON.stringify(value), { nx: true, px });
    return reply === 'OK';
  }

  async del(key: string): Promise<void> {
    await this.redis.del(key);
  }

  async compareAndDelete(key: string, expected: string): Promise<boolean> {
    const deleted = await this.redis.eval(
      COMPARE_AND_DELETE_SCRIPT,
      [key],
      [JSON.stringify(expected)],
    );
    return Number(deleted) === 1;
  }
}
