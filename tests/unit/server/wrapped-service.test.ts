import { describe, expect, it } from 'vitest';
import { FINAL_YEAR_TTL_SECONDS } from '@/config/app';
import { WrappedError } from '@/core/errors';
import { wrappedCacheKey } from '@/server/cache/index';
import { MemoryStore } from '@/server/cache/memory';
import { FIXTURE_TOKENS } from '@/server/data-source';
import type { RateLimiter } from '@/server/ratelimit';
import {
  DEFAULT_TTL,
  parseCacheEntry,
  ttlConfigFromEnv,
  WrappedService,
} from '@/server/wrapped-service';
import { CountingSource, deferred, HOUR_MS, makeService, MID_YEAR, YEAR } from './helpers';

const key = (login: string) => wrappedCacheKey(YEAR, login);
const at = (base: Date, ms: number) => new Date(base.getTime() + ms);

class RecordingStore extends MemoryStore {
  readonly sets: { key: string; ttlSec: number; value: unknown }[] = [];
  override async set(key: string, value: unknown, ttlSec: number) {
    this.sets.push({ key, ttlSec, value });
    return super.set(key, value, ttlSec);
  }
}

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

  it('2 instances sharing one store (as Redis) call the source at most twice', async () => {
    const store = new MemoryStore();
    const source = new CountingSource();
    const a = makeService({ store, source });
    const b = makeService({ store, source });
    const gate = deferred();
    source.gate = gate.promise;

    const pending = Array.from({ length: 50 }, (_, i) =>
      (i % 2 ? a : b).service.get('fixture-polyglot', { now: MID_YEAR }),
    );
    // Let both instances reach the lock before the first fetch lands.
    await new Promise((r) => setTimeout(r, 10));
    gate.resolve();
    const results = await Promise.all(pending);

    expect(source.calls).toBeLessThanOrEqual(2);
    expect(source.calls).toBe(1); // the loser polled and found the winner's write
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it('releases the lock after a fill', async () => {
    const { service, store } = makeService();
    await service.get('fixture-polyglot', { now: MID_YEAR });
    expect(await store.get(`lock:${key('fixture-polyglot')}`)).toBeNull();
  });

  it('a loser falls through to a direct fetch when the lock holder never writes', async () => {
    const store = new MemoryStore();
    await store.setNX(`lock:${key('fixture-polyglot')}`, 'someone-else', 15_000);
    const { service, source, logs } = makeService({
      store,
      flight: {
        pollIntervalMs: 1,
        pollTimeoutMs: 20,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      },
    });

    const r = await service.get('fixture-polyglot', { now: MID_YEAR });
    expect(r.ok).toBe(true);
    expect(source.calls).toBe(1);
    expect(logs.some((l) => l.event === 'lock_wait_timeout')).toBe(true);
    // The foreign lock is untouched (compare-and-delete only deletes our own id).
    expect(await store.get(`lock:${key('fixture-polyglot')}`)).toBe('someone-else');
  });
});

describe('WrappedService: fresh / stale', () => {
  it('fresh hit → no source call, no refresh', async () => {
    const { service, source, scheduled } = makeService();
    const first = await service.get('fixture-polyglot', { now: MID_YEAR });
    const second = await service.get('fixture-polyglot', { now: at(MID_YEAR, 11 * HOUR_MS) });

    expect(first.cache).toBe('miss');
    expect(second.cache).toBe('fresh');
    expect(source.calls).toBe(1);
    expect(scheduled.tasks).toHaveLength(0);
  });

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

  it('uses year-aware TTLs: 7 d hard in progress, 30 d once the year is complete', async () => {
    const store = new RecordingStore();
    const { service } = makeService({ store });
    await service.get('fixture-polyglot', { now: MID_YEAR });
    await service.get('fixture-steady', { now: new Date(Date.UTC(YEAR + 1, 0, 5)) });

    expect(store.sets.map((s) => s.ttlSec)).toEqual([
      DEFAULT_TTL.hardSeconds,
      FINAL_YEAR_TTL_SECONDS,
    ]);
    // A complete-year entry stays fresh for 30 d.
    const r = await service.get('fixture-steady', {
      now: new Date(Date.UTC(YEAR + 1, 0, 5) + 29 * 24 * HOUR_MS),
    });
    expect(r.cache).toBe('fresh');
  });

  it('respects the configured fresh TTL', async () => {
    const { service } = makeService({ ttl: { freshSeconds: 60 } });
    await service.get('fixture-polyglot', { now: MID_YEAR });
    const r = await service.get('fixture-polyglot', { now: at(MID_YEAR, 61_000) });
    expect(r.cache).toBe('stale');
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

  it('NOT_FOUND expires after 1 h, IS_ORGANIZATION after 24 h', async () => {
    let clock = Date.UTC(YEAR, 5, 1);
    const store = new MemoryStore({ clock: () => clock });
    const { service, source } = makeService({ store });

    await service.get('fixture-missing', { now: MID_YEAR });
    await service.get('fixture-org', { now: MID_YEAR });
    expect(source.calls).toBe(2);

    clock += HOUR_MS + 1;
    await service.get('fixture-missing', { now: MID_YEAR });
    const org = await service.get('fixture-org', { now: MID_YEAR });
    expect(source.calls).toBe(3);
    expect(org.ok === false && org.error.code).toBe('IS_ORGANIZATION');
    expect(org.cache).toBe('negative');

    clock += 24 * HOUR_MS;
    await service.get('fixture-org', { now: MID_YEAR });
    expect(source.calls).toBe(4);
  });

  it('a user that disappears replaces the stale entry with a negative one', async () => {
    const { service, store, scheduled } = makeService();
    const ok = await service.get('fixture-polyglot', { now: MID_YEAR });
    if (!ok.ok) throw new Error('expected stats');
    // Pretend fixture-missing used to exist.
    await store.set(
      key('fixture-missing'),
      {
        kind: 'stats',
        stats: { ...ok.stats, profile: { ...ok.stats.profile, login: 'fixture-missing' } },
      },
      3600,
    );
    const stale = await service.get('fixture-missing', { now: at(MID_YEAR, 13 * HOUR_MS) });
    expect(stale.cache).toBe('stale');
    await scheduled.run();
    const gone = await service.get('fixture-missing', { now: at(MID_YEAR, 13 * HOUR_MS) });
    expect(gone.cache).toBe('negative');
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

  it('does not start a fetch once the budget is already spent', async () => {
    const source = new CountingSource();
    const { service } = makeService({
      source,
      data: { source, tokens: FIXTURE_TOKENS },
      timeoutSignal: () => AbortSignal.abort(new DOMException('budget', 'TimeoutError')),
    });
    const r = await service.get('fixture-polyglot', { now: MID_YEAR });
    expect(r.ok === false && r.error.code).toBe('UPSTREAM_TIMEOUT');
    expect(source.calls).toBe(0);
  });

  it('maps unexpected errors (e.g. a live-mode config error) to UPSTREAM_ERROR', async () => {
    const { service, logs } = makeService({
      data: () => Promise.reject(new Error('GITHUB_DATA_MODE=live needs GITHUB_TOKENS')),
    });
    const r = await service.get('somebody', { now: MID_YEAR });
    expect(r.ok === false && r.error.code).toBe('UPSTREAM_ERROR');
    expect(logs.some((l) => l.event === 'wrapped_unexpected_error')).toBe(true);
  });
});

describe('WrappedService: validation and cache reads', () => {
  it('INVALID_USERNAME without touching the cache or source', async () => {
    const { service, source } = makeService();
    for (const bad of ['-bad-', '', 'a'.repeat(40), '../../etc', 'with space', 'a--b']) {
      const r = await service.get(bad, { now: MID_YEAR });
      expect(r.ok === false && r.error.code).toBe('INVALID_USERNAME');
      expect(r.cache).toBe('bypass');
    }
    expect(source.calls).toBe(0);
  });

  it('returns the canonical login and shares one key across cases', async () => {
    const { service, source } = makeService();
    const r = await service.get('FIXTURE-Polyglot', { now: MID_YEAR });
    expect(r.ok && r.login).toBe('fixture-polyglot');
    const again = await service.get('fixture-POLYGLOT', { now: MID_YEAR });
    expect(again.cache).toBe('fresh');
    expect(source.calls).toBe(1);
  });

  it.each([
    ['an old schemaVersion', (s: Record<string, unknown>) => ({ ...s, schemaVersion: 0 })],
    ['another year', (s: Record<string, unknown>) => ({ ...s, year: YEAR - 1 })],
    ['viewer scope', (s: Record<string, unknown>) => ({ ...s, dataScope: 'viewer' })],
    ['a broken calendar', (s: Record<string, unknown>) => ({ ...s, calendar: { counts: [] } })],
  ])('treats a cached entry with %s as a miss', async (_name, mutate) => {
    const { service, source, store } = makeService();
    const ok = await service.get('fixture-polyglot', { now: MID_YEAR });
    if (!ok.ok) throw new Error('expected stats');
    await store.set(
      key('fixture-polyglot'),
      { kind: 'stats', stats: mutate({ ...ok.stats }) },
      3600,
    );

    const r = await service.get('fixture-polyglot', { now: MID_YEAR });
    expect(r.cache).toBe('miss');
    expect(source.calls).toBe(2);
  });

  it('parseCacheEntry rejects garbage', () => {
    for (const v of [
      null,
      'x',
      1,
      [],
      {},
      { kind: 'stats' },
      { kind: 'negative', code: 'RATE_LIMITED', at: MID_YEAR.toISOString() },
      { kind: 'negative', code: 'NOT_FOUND' },
    ]) {
      expect(parseCacheEntry(v, YEAR)).toBeNull();
    }
    expect(
      parseCacheEntry({ kind: 'negative', code: 'NOT_FOUND', at: MID_YEAR.toISOString() }, YEAR),
    ).toEqual({ kind: 'negative', code: 'NOT_FOUND', at: MID_YEAR.toISOString() });
  });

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

  it('is skipped without a client IP', async () => {
    const { l, calls } = limiter(false);
    const { service } = makeService({ limiter: l });
    const r = await service.get('fixture-polyglot', { now: MID_YEAR });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe('WrappedService: refresh (cron)', () => {
  it('re-fetches a fresh entry', async () => {
    const { service, source } = makeService();
    await service.get('fixture-polyglot', { now: MID_YEAR });
    const r = await service.refresh('fixture-polyglot', { now: at(MID_YEAR, 1_000) });
    expect(r?.ok).toBe(true);
    expect(source.calls).toBe(2);
  });

  it('skips (null) when another instance holds the lock', async () => {
    const { service, source, store } = makeService();
    await store.setNX(`lock:${key('fixture-polyglot')}`, 'other', 15_000);
    expect(await service.refresh('fixture-polyglot', { now: MID_YEAR })).toBeNull();
    expect(source.calls).toBe(0);
  });

  it('rejects invalid logins', async () => {
    const { service } = makeService();
    const r = await service.refresh('-nope', { now: MID_YEAR });
    expect(r?.ok === false && r.error.code).toBe('INVALID_USERNAME');
  });
});

describe('ttlConfigFromEnv', () => {
  it('defaults', () => {
    expect(ttlConfigFromEnv({})).toEqual(DEFAULT_TTL);
    expect(DEFAULT_TTL).toEqual({
      freshSeconds: 43_200,
      hardSeconds: 604_800,
      negativeSeconds: 3_600,
      negativeOrgSeconds: 86_400,
    });
  });

  it('reads positive integers and ignores junk', () => {
    expect(
      ttlConfigFromEnv({
        WRAPPED_FRESH_TTL_SECONDS: '600',
        WRAPPED_HARD_TTL_SECONDS: '7200',
        NEGATIVE_TTL_SECONDS: 'abc',
      }),
    ).toEqual({ ...DEFAULT_TTL, freshSeconds: 600, hardSeconds: 7200 });
    expect(
      ttlConfigFromEnv({ WRAPPED_FRESH_TTL_SECONDS: '-5', NEGATIVE_TTL_SECONDS: '1.5' }),
    ).toEqual(DEFAULT_TTL);
  });

  it('caps fresh at hard', () => {
    expect(
      ttlConfigFromEnv({ WRAPPED_FRESH_TTL_SECONDS: '9000', WRAPPED_HARD_TTL_SECONDS: '100' }),
    ).toMatchObject({ freshSeconds: 100, hardSeconds: 100 });
  });
});
