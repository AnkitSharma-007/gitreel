import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WrappedError } from '@/core/errors';
import { LiveGitHubSource } from '@/server/github/live-source';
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

  it('429 on every token → RATE_LIMITED with retryAfter', async () => {
    const { fetch } = mockFetch(() => emptyResponse(429, { 'retry-after': '120' }));
    const err = await source(fetch)
      .fetchRaw('fixture-heavy', YEAR, poolOf(2), { now: NOW })
      .catch((e: WrappedError) => e);
    expect(err).toBeInstanceOf(WrappedError);
    expect((err as WrappedError).code).toBe('RATE_LIMITED');
    expect((err as WrappedError).retryAfter).toBe(120);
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
