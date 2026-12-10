import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { GITHUB_TIMEOUT_MS } from '@/config/app';
import { WrappedError } from '@/core/errors';
import type { RawGraphQLEnvelope, RawUserOwner } from '@/core/raw';
import type { TokenProvider } from '@/server/contracts';
import {
  FixtureSource,
  realSleep,
  SIMULATED_UPSTREAM_DELAY_MS,
} from '@/server/github/fixture-source';
import { LiveGitHubSource } from '@/server/github/live-source';

const dir = fileURLToPath(new URL('../../../fixtures/github/', import.meta.url));
const tokens: TokenProvider = {
  scope: 'public',
  acquire: () => Promise.reject(new Error('fixtures never acquire tokens')),
};
const fixtureYear = Number(
  (
    (JSON.parse(readFileSync(`${dir}fixture-heavy.json`, 'utf8')) as RawGraphQLEnvelope).data!
      .owner as RawUserOwner
  ).contributionsCollection.startedAt.slice(0, 4),
);
const instant = () => Promise.resolve();

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'resolved';
  } catch (e) {
    return e instanceof WrappedError ? e.code : `other: ${(e as Error).message}`;
  }
}

describe('FixtureSource', () => {
  it('serves fixture files case-insensitively and caches reads', async () => {
    const readText = vi.fn((p: string) => Promise.resolve(readFileSync(p, 'utf8')));
    const src = new FixtureSource({ dir, readText });
    expect(src.kind).toBe('fixtures');
    const a = await src.fetchRaw('Fixture-Polyglot', fixtureYear, tokens);
    const b = await src.fetchRaw('fixture-polyglot', fixtureYear, tokens);
    expect(a.owner?.login).toBe('fixture-polyglot');
    expect(b).toBe(a);
    expect(readText).toHaveBeenCalledTimes(1);
  });

  it('uses <cwd>/fixtures/github by default', async () => {
    const raw = await new FixtureSource().fetchRaw('fixture-heavy', fixtureYear, tokens);
    expect(raw.owner?.__typename).toBe('User');
  });

  it('maps missing, unknown, invalid, org and null-owner logins', async () => {
    const src = new FixtureSource({ dir });
    expect(await codeOf(src.fetchRaw('fixture-missing', fixtureYear, tokens))).toBe('NOT_FOUND');
    expect(await codeOf(src.fetchRaw('fixture-org', fixtureYear, tokens))).toBe('IS_ORGANIZATION');
    expect(await codeOf(src.fetchRaw('fixture-nobody-here', fixtureYear, tokens))).toBe(
      'NOT_FOUND',
    );
    expect(await codeOf(src.fetchRaw('torvalds', fixtureYear, tokens))).toBe('NOT_FOUND');
    expect(await codeOf(src.fetchRaw('../../etc/passwd', fixtureYear, tokens))).toBe('NOT_FOUND');
  });

  it('simulates exhausted tokens', async () => {
    const err = await new FixtureSource({ dir })
      .fetchRaw('fixture-ratelimited', fixtureYear, tokens)
      .catch((e) => e);
    expect(err).toBeInstanceOf(WrappedError);
    expect(err).toMatchObject({ code: 'RATE_LIMITED', httpStatus: 429, retryAfter: 900 });
  });

  it('simulates a 9 s delay that hits the 8 s timeout', async () => {
    const sleep = vi.fn(instant);
    const src = new FixtureSource({ dir, sleep });
    expect(await codeOf(src.fetchRaw('fixture-timeout', fixtureYear, tokens))).toBe(
      'UPSTREAM_TIMEOUT',
    );
    expect(sleep).toHaveBeenCalledWith(GITHUB_TIMEOUT_MS, undefined);

    const patient = new FixtureSource({ dir, sleep, timeoutMs: 10_000 });
    const raw = await patient.fetchRaw('fixture-timeout', fixtureYear, tokens);
    expect(raw.owner?.login).toBe('fixture-flaky');
    expect(sleep).toHaveBeenLastCalledWith(SIMULATED_UPSTREAM_DELAY_MS, undefined);
  });

  it('works with fake timers and the real sleep', async () => {
    vi.useFakeTimers();
    try {
      const src = new FixtureSource({ dir });
      const p = codeOf(src.fetchRaw('fixture-timeout', fixtureYear, tokens));
      await vi.advanceTimersByTimeAsync(GITHUB_TIMEOUT_MS);
      expect(await p).toBe('UPSTREAM_TIMEOUT');
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts the simulated delay via the signal', async () => {
    const ctrl = new AbortController();
    const p = new FixtureSource({ dir }).fetchRaw('fixture-timeout', fixtureYear, tokens, {
      signal: ctrl.signal,
    });
    ctrl.abort(new Error('client went away'));
    await expect(p).rejects.toThrow('client went away');

    const pre = new AbortController();
    pre.abort(new Error('already'));
    await expect(realSleep(10, pre.signal)).rejects.toThrow('already');
    await expect(realSleep(1)).resolves.toBeUndefined();
  });

  it('fails odd calls of fixture-flaky with UPSTREAM_ERROR and serves even ones', async () => {
    const src = new FixtureSource({ dir });
    const results = [];
    for (let i = 0; i < 4; i++)
      results.push(await codeOf(src.fetchRaw('fixture-flaky', fixtureYear, tokens)));
    expect(results).toEqual(['UPSTREAM_ERROR', 'resolved', 'UPSTREAM_ERROR', 'resolved']);
    expect(new WrappedError('UPSTREAM_ERROR').httpStatus).toBe(502);
  });

  it('refuses fixtures generated for another year', async () => {
    const code = await codeOf(
      new FixtureSource({ dir }).fetchRaw('fixture-heavy', fixtureYear + 1, tokens),
    );
    expect(code).toMatch(/other: Fixture fixture-heavy was generated for \d+, not \d+/);
  });

  it('maps GraphQL error envelopes and rethrows unexpected read errors', async () => {
    const errorsOnly = new FixtureSource({
      readText: () => Promise.resolve(JSON.stringify({ data: null, errors: [{ message: 'x' }] })),
    });
    expect(await codeOf(errorsOnly.fetchRaw('fixture-x', fixtureYear, tokens))).toBe(
      'UPSTREAM_ERROR',
    );

    let calls = 0;
    const broken = new FixtureSource({
      readText: () => {
        calls += 1;
        return Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
      },
    });
    expect(await codeOf(broken.fetchRaw('fixture-x', fixtureYear, tokens))).toBe('other: EACCES');
    await codeOf(broken.fetchRaw('fixture-x', fixtureYear, tokens));
    expect(calls).toBe(2); // failed reads are not cached
  });
});

describe('LiveGitHubSource stub', () => {
  it('throws until P04 implements it', async () => {
    const live = new LiveGitHubSource();
    expect(live.kind).toBe('live');
    await expect(live.fetchRaw()).rejects.toThrow('not implemented (P04)');
  });
});
