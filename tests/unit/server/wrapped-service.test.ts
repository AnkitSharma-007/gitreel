import { describe, expect, it } from 'vitest';
import { WrappedError } from '@/core/errors';
import { wrappedCacheKey } from '@/server/cache/index';
import { MemoryStore } from '@/server/cache/memory';
import { FIXTURE_TOKENS } from '@/server/data-source';
import type { RateLimiter } from '@/server/ratelimit';
import { WrappedService } from '@/server/wrapped-service';
import { deferred, HOUR_MS, makeService, MID_YEAR, YEAR } from './helpers';

const key = (login: string) => wrappedCacheKey(YEAR, login);
const at = (base: Date, ms: number) => new Date(base.getTime() + ms);

describe('WrappedService: single-flight', () => {
  it('50 concurrent get() calls for one uncached login hit the source exactly once', async () => {
    const { service, source } = makeService();
    const gate = deferred();
    source.gate = gate.promise;

    const pending = Array.from({ length: 50 }, () =>
      service.get('fixture-polyglot', { now: MID_YEAR }),
    );
    gate.resolve();
    const results = await Promise.all(pending);

    expect(source.calls).toBe(1);
    expect(results.every((r) => r.ok && r.stats.profile.login === 'fixture-polyglot')).toBe(true);
  });
});

describe('WrappedService: fresh / stale', () => {
  it('stale hit → stale value returned immediately and one background refresh scheduled', async () => {
    const { service, source, scheduled } = makeService();
    const first = await service.get('fixture-polyglot', { now: MID_YEAR });
    const later = at(MID_YEAR, 13 * HOUR_MS);

    const stale = await service.get('fixture-polyglot', { now: later });
    const staleAgain = await service.get('fixture-polyglot', { now: later });

    expect(stale.cache).toBe('stale');
    expect(staleAgain.cache).toBe('stale');
    expect(stale.ok && first.ok && stale.stats.generatedAt).toBe(
      first.ok && first.stats.generatedAt,
    );
    expect(source.calls).toBe(1); // nothing awaited the refresh
    expect(scheduled.tasks).toHaveLength(1); // deduped

    await scheduled.run();
    expect(source.calls).toBe(2);
    const refreshed = await service.get('fixture-polyglot', { now: later });
    expect(refreshed.cache).toBe('fresh');
    expect(refreshed.ok && refreshed.stats.generatedAt).toBe(later.toISOString());
  });

  it('year rollover: an entry computed on Dec 30, read on Jan 2, is stale', async () => {
    const { service, source, scheduled } = makeService();
    const dec30 = new Date(Date.UTC(YEAR, 11, 30, 12));
    const jan2 = new Date(Date.UTC(YEAR + 1, 0, 2, 12));

    const before = await service.get('fixture-polyglot', { now: dec30 });
    expect(before.ok && before.stats.isYearComplete).toBe(false);

    const after = await service.get('fixture-polyglot', { now: jan2 }); // 3 days < 7 d hard TTL
    expect(after.cache).toBe('stale');
    expect(scheduled.tasks).toHaveLength(1);

    await scheduled.run();
    expect(source.calls).toBe(2);
    const final = await service.get('fixture-polyglot', { now: jan2 });
    expect(final.cache).toBe('fresh');
    expect(final.ok && final.stats.isYearComplete).toBe(true);
  });
});

describe('WrappedService: negative cache', () => {
  it('a second NOT_FOUND lookup within the TTL makes no source call', async () => {
    const { service, source } = makeService();
    const first = await service.get('fixture-missing', { now: MID_YEAR });
    const second = await service.get('fixture-missing', { now: MID_YEAR });

    expect(first.ok === false && first.error.code).toBe('NOT_FOUND');
    expect(first.cache).toBe('miss');
    expect(second.ok === false && second.error.code).toBe('NOT_FOUND');
    expect(second.cache).toBe('negative');
    expect(source.calls).toBe(1);
  });
});

describe('WrappedService: transient errors', () => {
  async function seedStale(h: ReturnType<typeof makeService>, login: string) {
    const ok = await h.service.get('fixture-polyglot', { now: MID_YEAR });
    if (!ok.ok) throw new Error('expected stats');
    await h.store.set(
      key(login),
      { kind: 'stats', stats: { ...ok.stats, profile: { ...ok.stats.profile, login } } },
      3600,
    );
  }

  it('fixture-ratelimited with a stale entry present → stale served (and kept)', async () => {
    const h = makeService();
    await seedStale(h, 'fixture-ratelimited');
    const later = at(MID_YEAR, 13 * HOUR_MS);

    const r = await h.service.get('fixture-ratelimited', { now: later });
    expect(r.ok).toBe(true);
    expect(r.cache).toBe('stale');

    await h.scheduled.run(); // the refresh fails with RATE_LIMITED
    expect(
      h.logs.some((l) => l.event === 'stale_refresh_failed' && l.fields.code === 'RATE_LIMITED'),
    ).toBe(true);

    const again = await h.service.get('fixture-ratelimited', { now: later });
    expect(again.ok && again.login).toBe('fixture-ratelimited');
    expect(again.cache).toBe('stale');
  });

  it('fixture-ratelimited without a stale entry → RATE_LIMITED with retryAfter, not cached', async () => {
    const { service, source } = makeService();
    const r = await service.get('fixture-ratelimited', { now: MID_YEAR });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('RATE_LIMITED');
    expect(r.error.httpStatus).toBe(429);
    expect(r.error.toPayload()).toEqual({ code: 'RATE_LIMITED', retryAfter: 900 });

    await service.get('fixture-ratelimited', { now: MID_YEAR });
    expect(source.calls).toBe(2);
  });

  it('fixture-flaky: the 502 is not cached, the retry succeeds and is cached', async () => {
    const { service, source } = makeService();
    const first = await service.get('fixture-flaky', { now: MID_YEAR });
    expect(first.ok === false && first.error.code).toBe('UPSTREAM_ERROR');
    const second = await service.get('fixture-flaky', { now: MID_YEAR });
    expect(second.ok).toBe(true);
    const third = await service.get('fixture-flaky', { now: MID_YEAR });
    expect(third.cache).toBe('fresh');
    expect(source.calls).toBe(2);
  });

  it('maps an exhausted time budget to UPSTREAM_TIMEOUT', async () => {
    const controller = new AbortController();
    const hanging = {
      kind: 'live' as const,
      fetchRaw: (_l: string, _y: number, _t: unknown, opts?: { signal?: AbortSignal }) =>
        new Promise<never>((_, reject) => {
          started.resolve();
          opts?.signal?.addEventListener('abort', () => reject(opts.signal!.reason));
        }),
    };
    const started = deferred();
    const { service } = makeService({
      data: { source: hanging, tokens: FIXTURE_TOKENS },
      timeoutSignal: () => controller.signal,
    });
    const pending = service.get('somebody', { now: MID_YEAR });
    await started.promise;
    controller.abort(new DOMException('budget', 'TimeoutError'));
    const r = await pending;
    expect(r.ok === false && r.error.code).toBe('UPSTREAM_TIMEOUT');
  });
});

describe('WrappedService: validation and cache reads', () => {
  it('keeps serving when the store is down (read and write errors are logged)', async () => {
    const broken = new MemoryStore();
    broken.get = () => Promise.reject(new Error('redis down'));
    broken.set = () => Promise.reject(new Error('redis down'));
    broken.setNX = () => Promise.reject(new Error('redis down'));
    const { service, logs } = makeService({ store: broken });

    const r = await service.get('fixture-polyglot', { now: MID_YEAR });
    expect(r.ok).toBe(true);
    const events = logs.map((l) => l.event);
    expect(events).toContain('cache_read_failed');
    expect(events).toContain('cache_write_failed');
    expect(events).toContain('lock_unavailable');
  });
});

describe('WrappedService: per-IP rate limit', () => {
  function limiter(allow: boolean) {
    const calls: string[] = [];
    const l: RateLimiter = {
      limit: async (ip) => {
        calls.push(ip);
        return allow ? { success: true, retryAfter: 0 } : { success: false, retryAfter: 42 };
      },
    };
    return { l, calls };
  }

  it('applies to misses only', async () => {
    const { l, calls } = limiter(true);
    const { service } = makeService({ limiter: l });
    await service.get('fixture-polyglot', { now: MID_YEAR, clientIp: '203.0.113.7' });
    await service.get('fixture-polyglot', { now: MID_YEAR, clientIp: '203.0.113.7' });
    await service.get('fixture-missing', { now: MID_YEAR, clientIp: '203.0.113.7' });
    await service.get('fixture-missing', { now: MID_YEAR, clientIp: '203.0.113.7' });
    expect(calls).toHaveLength(2); // one per miss; hits and negative hits are free
  });

  it('a limited client gets RATE_LIMITED with retryAfter, but cached hits still work', async () => {
    const { l } = limiter(false);
    const { service, source, store } = makeService({ limiter: l });

    const miss = await service.get('fixture-polyglot', { now: MID_YEAR, clientIp: '203.0.113.7' });
    expect(miss.ok).toBe(false);
    if (miss.ok) return;
    expect(miss.error).toBeInstanceOf(WrappedError);
    expect(miss.error.toPayload()).toEqual({ code: 'RATE_LIMITED', retryAfter: 42 });
    expect(miss.cache).toBe('bypass');
    expect(source.calls).toBe(0);

    // Warm the cache without an IP (e.g. the cron), then the limited client gets a hit.
    const warm = new WrappedService({
      store,
      data: { source, tokens: FIXTURE_TOKENS },
      log: () => {},
    });
    await warm.get('fixture-polyglot', { now: MID_YEAR });
    const hit = await service.get('fixture-polyglot', { now: MID_YEAR, clientIp: '203.0.113.7' });
    expect(hit.cache).toBe('fresh');
  });
});

describe('WrappedService: refresh (cron)', () => {
  it('skips (null) when another instance holds the lock', async () => {
    const { service, source, store } = makeService();
    await store.setNX(`lock:${key('fixture-polyglot')}`, 'other', 15_000);
    expect(await service.refresh('fixture-polyglot', { now: MID_YEAR })).toBeNull();
    expect(source.calls).toBe(0);
  });
});
