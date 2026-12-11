import { describe, expect, it } from 'vitest';
import { MemoryStore } from '@/server/cache/memory';
import {
  LOCK_TTL_MS,
  POLL_INTERVAL_MS,
  POLL_TIMEOUT_MS,
  SingleFlight,
} from '@/server/cache/single-flight';
import { captureLogger, deferred } from './helpers';

describe('SingleFlight', () => {
  it('uses the plan defaults (15 s lock, 250 ms poll, 8 s wait)', () => {
    expect([LOCK_TTL_MS, POLL_INTERVAL_MS, POLL_TIMEOUT_MS]).toEqual([15_000, 250, 8_000]);
  });

  it('share() dedupes concurrent calls and forgets settled ones', async () => {
    const f = new SingleFlight(new MemoryStore());
    let calls = 0;
    const gate = deferred<number>();
    const fn = () => {
      calls += 1;
      return gate.promise;
    };
    const a = f.share('k', fn);
    const b = f.share('k', fn);
    expect(f.pending).toBe(1);
    gate.resolve(7);
    expect(await Promise.all([a, b])).toEqual([7, 7]);
    expect(calls).toBe(1);
    expect(f.pending).toBe(0);

    await f.share('k', async () => {
      calls += 1;
    });
    expect(calls).toBe(2);
  });

  it('share() propagates rejections to every caller and then clears', async () => {
    const f = new SingleFlight(new MemoryStore());
    const p1 = f.share('k', () => Promise.reject(new Error('boom')));
    const p2 = f.share('k', () => Promise.resolve('never'));
    await expect(p1).rejects.toThrow('boom');
    await expect(p2).rejects.toThrow('boom');
    expect(f.pending).toBe(0);
  });

  it('withLock() runs fn under SET NX PX and releases with compare-and-delete', async () => {
    const store = new MemoryStore();
    const f = new SingleFlight(store, { newId: () => 'id-1' });
    const r = await f.withLock(
      'wrapped:k',
      async () => {
        expect(await store.get('lock:wrapped:k')).toBe('id-1');
        return 'won';
      },
      async () => 'lost',
    );
    expect(r).toBe('won');
    expect(await store.get('lock:wrapped:k')).toBeNull();
  });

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

  it('withLock() runs onLocked when another holder has the lock', async () => {
    const store = new MemoryStore();
    await store.setNX('lock:k', 'other', 15_000);
    const f = new SingleFlight(store);
    expect(
      await f.withLock(
        'k',
        async () => 'won',
        async () => 'lost',
      ),
    ).toBe('lost');
    expect(await store.get('lock:k')).toBe('other');
  });

  it('withLock() runs unlocked if the store fails, and logs a failed release', async () => {
    const { log, lines } = captureLogger();
    const store = new MemoryStore();
    store.setNX = () => Promise.reject(new Error('down'));
    const f = new SingleFlight(store, { log });
    expect(
      await f.withLock(
        'k',
        async () => 'ran',
        async () => 'lost',
      ),
    ).toBe('ran');

    const store2 = new MemoryStore();
    store2.compareAndDelete = () => Promise.reject(new Error('down'));
    const f2 = new SingleFlight(store2, { log });
    expect(
      await f2.withLock(
        'k',
        async () => 'ran',
        async () => 'lost',
      ),
    ).toBe('ran');
    expect(lines.map((l) => l.event)).toEqual(['lock_unavailable', 'lock_release_failed']);
  });

  it('poll() returns the first non-null probe result', async () => {
    const f = new SingleFlight(new MemoryStore(), { sleep: async () => {} });
    let n = 0;
    expect(await f.poll(async () => (++n >= 3 ? 'found' : null))).toBe('found');
    expect(n).toBe(3);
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

  it('poll() survives a throwing probe', async () => {
    const { log, lines } = captureLogger();
    const f = new SingleFlight(new MemoryStore(), { sleep: async () => {}, log });
    let n = 0;
    const r = await f.poll(async () => {
      n += 1;
      if (n === 1) throw new Error('read failed');
      return 'ok';
    });
    expect(r).toBe('ok');
    expect(lines[0]?.event).toBe('lock_poll_failed');
  });
});
