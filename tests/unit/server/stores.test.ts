import { describe, expect, it } from 'vitest';
import { createCacheBackend, lockKey, wrappedCacheKey } from '@/server/cache/index';
import { MemoryStore } from '@/server/cache/memory';
import {
  COMPARE_AND_DELETE_SCRIPT,
  redisConfigFromEnv,
  RedisStore,
  type RedisCommands,
} from '@/server/cache/redis';
import { captureLogger } from './helpers';

describe('MemoryStore', () => {
  it('round-trips JSON values and copies them', async () => {
    const s = new MemoryStore();
    const value = { a: 1, nested: { b: [1, 2] } };
    await s.set('k', value, 60);
    value.nested.b.push(3);
    const read = (await s.get('k')) as typeof value;
    expect(read).toEqual({ a: 1, nested: { b: [1, 2] } });
    read.a = 99;
    expect(await s.get('k')).toEqual({ a: 1, nested: { b: [1, 2] } });
    expect(await s.get('missing')).toBeNull();
  });

  it('expires keys after their TTL', async () => {
    let t = 0;
    const s = new MemoryStore({ clock: () => t });
    await s.set('k', 'v', 10);
    t = 9_999;
    expect(await s.get('k')).toBe('v');
    t = 10_000;
    expect(await s.get('k')).toBeNull();
    expect(s.size).toBe(0);
  });

  it('evicts the least recently used key at capacity', async () => {
    const s = new MemoryStore({ maxEntries: 2 });
    await s.set('a', 1, 60);
    await s.set('b', 2, 60);
    await s.get('a'); // a is now most recent
    await s.set('c', 3, 60);
    expect(await s.get('b')).toBeNull();
    expect(await s.get('a')).toBe(1);
    expect(await s.get('c')).toBe(3);
  });

  it('setNX acquires once until expiry; compareAndDelete only deletes the owner', async () => {
    let t = 0;
    const s = new MemoryStore({ clock: () => t });
    expect(await s.setNX('lock', 'me', 1_000)).toBe(true);
    expect(await s.setNX('lock', 'you', 1_000)).toBe(false);
    expect(await s.compareAndDelete('lock', 'you')).toBe(false);
    expect(await s.compareAndDelete('lock', 'me')).toBe(true);
    expect(await s.setNX('lock', 'you', 1_000)).toBe(true);
    t = 1_000;
    expect(await s.setNX('lock', 'me', 1_000)).toBe(true);
    expect(await s.compareAndDelete('missing', 'x')).toBe(false);
  });

  it('del removes a key', async () => {
    const s = new MemoryStore();
    await s.set('k', 1, 60);
    await s.del('k');
    expect(await s.get('k')).toBeNull();
  });

  it('rejects bad TTLs, non-JSON values and bad capacities', async () => {
    const s = new MemoryStore();
    await expect(s.set('k', 1, 0)).rejects.toThrow(RangeError);
    await expect(s.set('k', undefined, 10)).rejects.toThrow(TypeError);
    expect(() => new MemoryStore({ maxEntries: 0 })).toThrow(RangeError);
  });
});

/** A tiny in-memory fake of the Upstash commands RedisStore uses. */
function fakeRedis() {
  const data = new Map<string, string>();
  const calls: { cmd: string; args: unknown[] }[] = [];
  const redis: RedisCommands = {
    async get(key) {
      calls.push({ cmd: 'get', args: [key] });
      return data.get(key) ?? null;
    },
    async set(key, value, opts) {
      calls.push({ cmd: 'set', args: [key, value, opts] });
      if ('nx' in opts && data.has(key)) return null;
      data.set(key, value);
      return 'OK';
    },
    async del(...keys) {
      calls.push({ cmd: 'del', args: keys });
      keys.forEach((k) => data.delete(k));
      return keys.length;
    },
    async eval(script, keys, args) {
      calls.push({ cmd: 'eval', args: [script, keys, args] });
      if (data.get(keys[0]!) === args[0]) {
        data.delete(keys[0]!);
        return 1;
      }
      return 0;
    },
  };
  return { redis, data, calls };
}

describe('RedisStore', () => {
  it('stores JSON text with EX and parses it back', async () => {
    const { redis, data, calls } = fakeRedis();
    const s = new RedisStore(redis);
    await s.set('k', { a: 1 }, 604_800);
    expect(data.get('k')).toBe('{"a":1}');
    expect(calls[0]).toEqual({ cmd: 'set', args: ['k', '{"a":1}', { ex: 604_800 }] });
    expect(await s.get('k')).toEqual({ a: 1 });
    expect(await s.get('nope')).toBeNull();
  });

  it('treats non-JSON values as a miss', async () => {
    const { redis, data } = fakeRedis();
    data.set('k', 'not json{');
    expect(await new RedisStore(redis).get('k')).toBeNull();
  });

  it('setNX uses NX PX; compareAndDelete runs the Lua script', async () => {
    const { redis, calls } = fakeRedis();
    const s = new RedisStore(redis);
    expect(await s.setNX('lock:k', 'id-1', 15_000)).toBe(true);
    expect(calls.at(-1)).toEqual({
      cmd: 'set',
      args: ['lock:k', '"id-1"', { nx: true, px: 15_000 }],
    });
    expect(await s.setNX('lock:k', 'id-2', 15_000)).toBe(false);
    expect(await s.compareAndDelete('lock:k', 'id-2')).toBe(false);
    expect(await s.compareAndDelete('lock:k', 'id-1')).toBe(true);
    expect(calls.at(-1)?.args[0]).toBe(COMPARE_AND_DELETE_SCRIPT);
    await s.del('x');
    expect(calls.at(-1)).toEqual({ cmd: 'del', args: ['x'] });
  });

  it('rejects bad TTLs', async () => {
    const s = new RedisStore(fakeRedis().redis);
    await expect(s.set('k', 1, 0)).rejects.toThrow(RangeError);
    await expect(s.setNX('k', 'v', -1)).rejects.toThrow(RangeError);
  });
});

describe('redisConfigFromEnv / createCacheBackend', () => {
  it('accepts either name pair, preferring UPSTASH_*', () => {
    expect(redisConfigFromEnv({})).toBeNull();
    expect(redisConfigFromEnv({ UPSTASH_REDIS_REST_URL: 'https://u' })).toBeNull();
    expect(redisConfigFromEnv({ KV_REST_API_URL: 'https://kv', KV_REST_API_TOKEN: 't2' })).toEqual({
      url: 'https://kv',
      token: 't2',
      from: 'KV_REST_API',
    });
    expect(
      redisConfigFromEnv({
        UPSTASH_REDIS_REST_URL: 'https://u',
        UPSTASH_REDIS_REST_TOKEN: 't1',
        KV_REST_API_URL: 'https://kv',
        KV_REST_API_TOKEN: 't2',
      }),
    ).toEqual({ url: 'https://u', token: 't1', from: 'UPSTASH_REDIS_REST' });
  });

  it('falls back to memory with one log line, and picks Redis when configured', () => {
    const { log, lines } = captureLogger();
    const mem = createCacheBackend({}, log);
    expect(mem.store.kind).toBe('memory');
    expect(mem.redis).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'warn',
      event: 'cache_store',
      fields: { kind: 'memory' },
    });

    const secret = 'SECRET_TOKEN_VALUE_1234';
    const red = createCacheBackend(
      { KV_REST_API_URL: 'https://example.upstash.io', KV_REST_API_TOKEN: secret },
      log,
    );
    expect(red.store.kind).toBe('redis');
    expect(red.redis).not.toBeNull();
    expect(JSON.stringify(lines)).not.toContain(secret);
  });

  it('builds year-scoped, lowercase keys', () => {
    expect(wrappedCacheKey(2030, 'TorValds')).toBe('wrapped:2030:torvalds');
    expect(lockKey('wrapped:2030:torvalds')).toBe('lock:wrapped:2030:torvalds');
  });
});
