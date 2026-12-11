import { describe, expect, it } from 'vitest';
import { MemoryStore } from '@/server/cache/memory';
import { COMPARE_AND_DELETE_SCRIPT, RedisStore, type RedisCommands } from '@/server/cache/redis';

describe('MemoryStore', () => {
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
});
