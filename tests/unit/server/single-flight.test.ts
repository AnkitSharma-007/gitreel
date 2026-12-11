import { describe, expect, it } from 'vitest';
import { MemoryStore } from '@/server/cache/memory';
import { SingleFlight } from '@/server/cache/single-flight';

describe('SingleFlight', () => {
  it('withLock() releases even when fn throws', async () => {
    const store = new MemoryStore();
    const f = new SingleFlight(store);
    await expect(
      f.withLock(
        'k',
        () => Promise.reject(new Error('x')),
        async () => 'lost',
      ),
    ).rejects.toThrow('x');
    expect(await store.get('lock:k')).toBeNull();
  });

  it('poll() gives up after the timeout (250 ms × 32 ≈ 8 s) and on abort', async () => {
    let t = 0;
    const sleeps: number[] = [];
    const f = new SingleFlight(new MemoryStore(), {
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
      monotonic: () => t,
    });
    expect(await f.poll(async () => null)).toBeNull();
    expect(sleeps.every((ms) => ms === 250)).toBe(true);
    expect(sleeps).toHaveLength(32);

    const controller = new AbortController();
    let probes = 0;
    const p = f.poll(async () => {
      probes += 1;
      controller.abort();
      return null;
    }, controller.signal);
    expect(await p).toBeNull();
    expect(probes).toBe(1);
  });
});
