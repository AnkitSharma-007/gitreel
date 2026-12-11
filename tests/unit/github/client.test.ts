import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { computeWrappedStats } from '@/core/compute';
import { WrappedError } from '@/core/errors';
import { parseWrappedStats } from '@/core/schema';
import type { TokenProvider } from '@/server/contracts';
import { fetchWrapped, rateFromHeaders, retryAfterFromHeaders } from '@/server/github/client';
import { LiveGitHubSource, timeoutFromEnv } from '@/server/github/live-source';
import { WRAPPED_QUERY } from '@/server/github/query';
import { PoolTokenProvider } from '@/server/github/token-provider';

import {
  captureLogger,
  delayedResponse,
  emptyResponse,
  fakeTimeoutSignal,
  jsonResponse,
  loadFixture,
  mockFetch,
  NOW,
  staticSource,
  TOKENS,
  YEAR,
} from './helpers';

const heavy = loadFixture('fixture-heavy');
const missing = loadFixture('fixture-missing');
const org = loadFixture('fixture-org');

/** Every log line written by any test in this file (checked for secrets at the end). */
const allLogs = captureLogger();
const consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  for (const m of ['log', 'info', 'warn', 'error'] as const) {
    consoleSpies.push(vi.spyOn(console, m));
  }
});
afterEach(() => {
  vi.useRealTimers();
});

function poolOf(n: number, clock: () => number = () => NOW.getTime()): PoolTokenProvider {
  return new PoolTokenProvider(
    TOKENS.slice(0, n).map((t, i) => staticSource(`pat#${i + 1}`, t)),
    { clock, random: () => 0, log: allLogs.log },
  );
}

function source(
  fetchImpl: typeof fetch,
  extra: Partial<ConstructorParameters<typeof LiveGitHubSource>[0]> = {},
) {
  return new LiveGitHubSource({
    fetch: fetchImpl,
    log: allLogs.log,
    clock: () => NOW.getTime(),
    ...extra,
  });
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'resolved';
  } catch (e) {
    return e instanceof WrappedError ? e.code : `other: ${(e as Error)?.message ?? String(e)}`;
  }
}

describe('LiveGitHubSource: success', () => {
  it('POSTs the query with variables and a bearer token, and reports rateLimit to the pool', async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse(heavy, {
        headers: {
          'x-ratelimit-limit': '5000',
          'x-ratelimit-remaining': '4999',
          'x-ratelimit-reset': '1900000000',
        },
      }),
    );
    const pool = poolOf(2);
    const live = source(fetch);
    expect(live.kind).toBe('live');

    const raw = await live.fetchRaw('Fixture-Heavy', YEAR, pool, { now: NOW });
    expect(raw).toEqual(heavy.data);

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe('https://api.github.com/graphql');
    expect(call.token).toBe(TOKENS[0]);
    expect(call.headers.get('user-agent')).toBe('gitreel');
    expect(call.body!.query).toBe(WRAPPED_QUERY);
    expect(call.body!.variables).toEqual({
      login: 'Fixture-Heavy',
      from: `${YEAR}-01-01T00:00:00Z`,
      to: NOW.toISOString().replace('.000', ''),
      mergedQuery: `author:Fixture-Heavy is:pr is:merged merged:${YEAR}-01-01..${YEAR}-12-31`,
      maxRepos: 50,
    });

    const h = pool.snapshot()[0]!;
    expect(h.remaining).toBe(heavy.data!.rateLimit!.remaining);
    expect(h.resetAt).toBe(Date.parse(heavy.data!.rateLimit!.resetAt));
    expect(h.limit).toBe(5000);
  });

  it('feeds compute and the schema end to end', async () => {
    const { fetch } = mockFetch(() => jsonResponse(heavy));
    const raw = await source(fetch).fetchRaw('fixture-heavy', YEAR, poolOf(1), { now: NOW });
    const stats = parseWrappedStats(computeWrappedStats(raw, { year: YEAR, now: NOW }));
    expect(stats.profile.login).toBe('fixture-heavy');
  });

  it('falls back to x-ratelimit headers when the body has no rateLimit', async () => {
    const body = { data: { ...heavy.data!, rateLimit: null } };
    const { fetch } = mockFetch(() =>
      jsonResponse(body, {
        headers: { 'x-ratelimit-remaining': '42', 'x-ratelimit-reset': '1900000000' },
      }),
    );
    const pool = poolOf(1);
    await source(fetch).fetchRaw('fixture-heavy', YEAR, pool, { now: NOW });
    expect(pool.snapshot()[0]).toMatchObject({ remaining: 42, resetAt: 1_900_000_000_000 });
  });
});

describe('LiveGitHubSource: owner mapping', () => {
  it('owner: null → NOT_FOUND, without a retry', async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse(missing));
    expect(await codeOf(source(fetch).fetchRaw('ghost-user', YEAR, poolOf(2), { now: NOW }))).toBe(
      'NOT_FOUND',
    );
    expect(calls).toHaveLength(1);
  });

  it('an Organization → IS_ORGANIZATION, without a retry', async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse(org));
    expect(await codeOf(source(fetch).fetchRaw('some-org', YEAR, poolOf(2), { now: NOW }))).toBe(
      'IS_ORGANIZATION',
    );
    expect(calls).toHaveLength(1);
  });

  it('NOT_FOUND-typed GraphQL errors with no data → NOT_FOUND', async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse({ data: null, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve' }] }),
    );
    expect(await codeOf(source(fetch).fetchRaw('ghost', YEAR, poolOf(1), { now: NOW }))).toBe(
      'NOT_FOUND',
    );
  });

  it('owner null caused by an error on the owner path is retried, not NOT_FOUND', async () => {
    const { fetch, calls } = mockFetch((_c, i) =>
      i === 0
        ? jsonResponse({
            data: { ...heavy.data!, owner: null },
            errors: [
              { type: 'INTERNAL', path: ['owner', 'contributionsCollection'], message: 'boom' },
            ],
          })
        : jsonResponse(heavy),
    );
    const raw = await source(fetch).fetchRaw('fixture-heavy', YEAR, poolOf(2), { now: NOW });
    expect(raw.owner?.login).toBe('fixture-heavy');
    expect(calls.map((c) => c.body!.variables!.maxRepos)).toEqual([50, 25]);
  });

  it('INVALID_USERNAME before any request', async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse(heavy));
    expect(await codeOf(source(fetch).fetchRaw('not valid', YEAR, poolOf(1), { now: NOW }))).toBe(
      'INVALID_USERNAME',
    );
    expect(calls).toHaveLength(0);
  });
});

describe('LiveGitHubSource: timeout and retry', () => {
  it('9 s delay → abort at 8 s → retry on another token with maxRepos 25 → UPSTREAM_TIMEOUT', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = mockFetch((_c, _i, init) =>
      delayedResponse(9_000, init, () => jsonResponse(heavy)),
    );
    const p = codeOf(
      source(fetch, { timeoutMs: 8_000, timeoutSignal: fakeTimeoutSignal }).fetchRaw(
        'fixture-heavy',
        YEAR,
        poolOf(3),
        {
          now: NOW,
        },
      ),
    );
    await vi.advanceTimersByTimeAsync(8_000);
    expect(calls).toHaveLength(2); // first aborted, retry in flight
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await p).toBe('UPSTREAM_TIMEOUT');
    expect(calls.map((c) => c.body!.variables!.maxRepos)).toEqual([50, 25]);
    expect(calls.map((c) => c.token)).toEqual([TOKENS[0], TOKENS[1]]);
  });

  it('a timeout followed by a fast retry resolves', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = mockFetch((_c, i, init) =>
      i === 0 ? delayedResponse(9_000, init, () => jsonResponse(heavy)) : jsonResponse(heavy),
    );
    const p = source(fetch, { timeoutMs: 8_000, timeoutSignal: fakeTimeoutSignal }).fetchRaw(
      'fixture-heavy',
      YEAR,
      poolOf(2),
      { now: NOW },
    );
    await vi.advanceTimersByTimeAsync(8_000);
    expect((await p).owner?.login).toBe('fixture-heavy');
    expect(calls.map((c) => c.body!.variables!.maxRepos)).toEqual([50, 25]);
  });

  it('with a single token, the timeout retry reuses it', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = mockFetch((_c, _i, init) =>
      delayedResponse(9_000, init, () => jsonResponse(heavy)),
    );
    const p = codeOf(
      source(fetch, { timeoutMs: 8_000, timeoutSignal: fakeTimeoutSignal }).fetchRaw(
        'fixture-heavy',
        YEAR,
        poolOf(1),
        {
          now: NOW,
        },
      ),
    );
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await p).toBe('UPSTREAM_TIMEOUT');
    expect(calls.map((c) => c.token)).toEqual([TOKENS[0], TOKENS[0]]);
  });

  it('uses the real AbortSignal.timeout by default', async () => {
    const { fetch } = mockFetch((_c, _i, init) =>
      delayedResponse(5_000, init, () => jsonResponse(heavy)),
    );
    const started = Date.now();
    expect(
      await codeOf(
        source(fetch, { timeoutMs: 20 }).fetchRaw('fixture-heavy', YEAR, poolOf(2), { now: NOW }),
      ),
    ).toBe('UPSTREAM_TIMEOUT');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('5xx → retry with maxRepos 25 → success', async () => {
    const { fetch, calls } = mockFetch((_c, i) =>
      i === 0 ? emptyResponse(502) : jsonResponse(heavy),
    );
    const raw = await source(fetch).fetchRaw('fixture-heavy', YEAR, poolOf(2), { now: NOW });
    expect(raw.owner?.login).toBe('fixture-heavy');
    expect(calls.map((c) => [c.token, c.body!.variables!.maxRepos])).toEqual([
      [TOKENS[0], 50],
      [TOKENS[1], 25],
    ]);
  });

  it('5xx twice → UPSTREAM_ERROR (two attempts only)', async () => {
    const { fetch, calls } = mockFetch(() => emptyResponse(503));
    expect(
      await codeOf(source(fetch).fetchRaw('fixture-heavy', YEAR, poolOf(3), { now: NOW })),
    ).toBe('UPSTREAM_ERROR');
    expect(calls).toHaveLength(2);
  });

  it('network errors and unreadable bodies are retried as upstream errors', async () => {
    const net = mockFetch((_c, i) =>
      i === 0 ? Promise.reject(new TypeError('fetch failed')) : jsonResponse(heavy),
    );
    expect(
      (await source(net.fetch).fetchRaw('fixture-heavy', YEAR, poolOf(2), { now: NOW })).owner,
    ).not.toBeNull();
    const bad = mockFetch(() => new Response('<html>oops</html>', { status: 200 }));
    expect(
      await codeOf(source(bad.fetch).fetchRaw('fixture-heavy', YEAR, poolOf(2), { now: NOW })),
    ).toBe('UPSTREAM_ERROR');
    expect(bad.calls.map((c) => c.body!.variables!.maxRepos)).toEqual([50, 25]);
  });

  it('GraphQL execution errors (no data) are retried with fewer repositories', async () => {
    const { fetch, calls } = mockFetch((_c, i) =>
      i === 0
        ? jsonResponse({
            data: null,
            errors: [{ message: 'Something went wrong while executing your query.' }],
          })
        : jsonResponse(heavy),
    );
    await source(fetch).fetchRaw('fixture-heavy', YEAR, poolOf(2), { now: NOW });
    expect(calls.map((c) => c.body!.variables!.maxRepos)).toEqual([50, 25]);
  });

  it('other 4xx are not retried', async () => {
    const { fetch, calls } = mockFetch(() => emptyResponse(400));
    expect(
      await codeOf(source(fetch).fetchRaw('fixture-heavy', YEAR, poolOf(3), { now: NOW })),
    ).toBe('UPSTREAM_ERROR');
    expect(calls).toHaveLength(1);
  });

  it('a caller abort rejects with its reason and does not retry', async () => {
    const controller = new AbortController();
    const { fetch, calls } = mockFetch((_c, _i, init) =>
      delayedResponse(5_000, init, () => jsonResponse(heavy)),
    );
    const p = source(fetch).fetchRaw('fixture-heavy', YEAR, poolOf(2), {
      now: NOW,
      signal: controller.signal,
    });
    controller.abort(new Error('client went away'));
    await expect(p).rejects.toThrow('client went away');
    expect(calls).toHaveLength(1);
  });
});

describe('LiveGitHubSource: token failures', () => {
  it('401 disables the token and retries on another with the same query', async () => {
    const { fetch, calls } = mockFetch((c) =>
      c.token === TOKENS[0] ? emptyResponse(401) : jsonResponse(heavy),
    );
    const pool = poolOf(3);
    await source(fetch).fetchRaw('fixture-heavy', YEAR, pool, { now: NOW });
    expect(calls.map((c) => [c.token, c.body!.variables!.maxRepos])).toEqual([
      [TOKENS[0], 50],
      [TOKENS[1], 50],
    ]);
    expect(pool.snapshot()[0]!.disabled).toBe(true);
  });

  it('401 on the only token → UPSTREAM_ERROR', async () => {
    const { fetch } = mockFetch(() => emptyResponse(401));
    expect(
      await codeOf(source(fetch).fetchRaw('fixture-heavy', YEAR, poolOf(1), { now: NOW })),
    ).toBe('UPSTREAM_ERROR');
  });

  it('403 with retry-after cools the token down and retries elsewhere', async () => {
    const { fetch } = mockFetch((c) =>
      c.token === TOKENS[0] ? emptyResponse(403, { 'retry-after': '90' }) : jsonResponse(heavy),
    );
    const pool = poolOf(2);
    await source(fetch).fetchRaw('fixture-heavy', YEAR, pool, { now: NOW });
    expect(pool.snapshot()[0]!.coolDownUntil).toBe(NOW.getTime() + 90_000);
  });

  it('429 on every token → RATE_LIMITED with retryAfter', async () => {
    const { fetch } = mockFetch(() => emptyResponse(429, { 'retry-after': '120' }));
    const err = await source(fetch)
      .fetchRaw('fixture-heavy', YEAR, poolOf(2), { now: NOW })
      .catch((e: WrappedError) => e);
    expect(err).toBeInstanceOf(WrappedError);
    expect((err as WrappedError).code).toBe('RATE_LIMITED');
    expect((err as WrappedError).retryAfter).toBe(120);
  });

  it('a 403 on the only token surfaces the pool verdict (RATE_LIMITED + retryAfter)', async () => {
    const { fetch, calls } = mockFetch(() => emptyResponse(403, { 'retry-after': '30' }));
    const err = (await source(fetch)
      .fetchRaw('fixture-heavy', YEAR, poolOf(1), { now: NOW })
      .catch((e: unknown) => e)) as WrappedError;
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.retryAfter).toBe(30);
    expect(calls).toHaveLength(1);
  });

  it('primary limit exhausted (GraphQL RATE_LIMITED, remaining 0) uses the reset time', async () => {
    const reset = Math.floor(NOW.getTime() / 1_000) + 600;
    const { fetch } = mockFetch(() =>
      jsonResponse(
        { data: null, errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] },
        { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } },
      ),
    );
    const pool = poolOf(1);
    const err = (await source(fetch)
      .fetchRaw('fixture-heavy', YEAR, pool, { now: NOW })
      .catch((e: unknown) => e)) as WrappedError;
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.retryAfter).toBe(600);
    expect(pool.snapshot()[0]).toMatchObject({ remaining: 0, resetAt: reset * 1_000 });
  });

  it('an exhausted pool rejects before any request', async () => {
    const pool = poolOf(1);
    (await pool.acquire()).release({
      ok: true,
      remaining: 0,
      resetAt: new Date(NOW.getTime() + 60_000).toISOString(),
    });
    const { fetch, calls } = mockFetch(() => jsonResponse(heavy));
    expect(await codeOf(source(fetch).fetchRaw('fixture-heavy', YEAR, pool, { now: NOW }))).toBe(
      'RATE_LIMITED',
    );
    expect(calls).toHaveLength(0);
  });

  it('works with any TokenProvider (contract only)', async () => {
    const released: unknown[] = [];
    const provider: TokenProvider = {
      scope: 'public',
      acquire: () =>
        Promise.resolve({ token: TOKENS[2], label: 'x', release: (o) => released.push(o) }),
    };
    const { fetch } = mockFetch(() => jsonResponse(heavy));
    await fetchWrapped('fixture-heavy', YEAR, provider, { now: NOW, fetch, log: allLogs.log });
    expect(released).toEqual([
      {
        ok: true,
        remaining: 4999,
        resetAt: heavy.data!.rateLimit!.resetAt,
        cost: heavy.data!.rateLimit!.cost,
      },
    ]);
  });
});

describe('header helpers', () => {
  it('rateFromHeaders', () => {
    expect(rateFromHeaders(new Headers())).toBeUndefined();
    expect(
      rateFromHeaders(
        new Headers({
          'x-ratelimit-remaining': '7',
          'x-ratelimit-reset': '1900000000',
          'x-ratelimit-limit': '5000',
        }),
      ),
    ).toEqual({ remaining: 7, resetAt: new Date(1_900_000_000_000).toISOString(), limit: 5000 });
  });

  it('retryAfterFromHeaders: seconds or HTTP date', () => {
    const now = Date.UTC(2030, 0, 1, 0, 0, 0);
    expect(retryAfterFromHeaders(new Headers(), now)).toBeUndefined();
    expect(retryAfterFromHeaders(new Headers({ 'retry-after': '15' }), now)).toBe(15);
    expect(
      retryAfterFromHeaders(
        new Headers({ 'retry-after': new Date(now + 30_000).toUTCString() }),
        now,
      ),
    ).toBe(30);
    expect(retryAfterFromHeaders(new Headers({ 'retry-after': 'soon' }), now)).toBeUndefined();
  });

  it('timeoutFromEnv', () => {
    expect(timeoutFromEnv(undefined)).toBe(8_000);
    expect(timeoutFromEnv('')).toBe(8_000);
    expect(timeoutFromEnv('abc')).toBe(8_000);
    expect(timeoutFromEnv('-5')).toBe(8_000);
    expect(timeoutFromEnv('12000')).toBe(12_000);
  });
});

afterAll(() => {
  // Token hygiene: no log line or console output ever contains a token.
  const logged = allLogs.text();
  expect(allLogs.lines.length).toBeGreaterThan(5);
  const printed = consoleSpies.flatMap((s) => s.mock.calls.flat().map(String)).join('\n');
  for (const token of TOKENS) {
    expect(logged).not.toContain(token);
    expect(printed).not.toContain(token);
    expect(logged).not.toContain(token.slice(0, -4));
  }
  expect(logged).toContain(`pat#1…${TOKENS[0].slice(-4)}`);
});
