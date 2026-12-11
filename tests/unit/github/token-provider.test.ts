import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { WrappedError } from '@/core/errors';
import type { TokenSource } from '@/server/contracts';
import {
  createTokenSourcesFromEnv,
  PoolTokenProvider,
  StaticTokenSource,
  tokenHint,
} from '@/server/github/token-provider';

import { captureLogger, staticSource, TOKENS } from './helpers';

const T0 = Date.UTC(2030, 0, 1, 12, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();

function pool3(opts: { random?: number } = {}) {
  let now = T0;
  const logger = captureLogger();
  const sources = TOKENS.map((t, i) => staticSource(`pat#${i + 1}`, t));
  const pool = new PoolTokenProvider(sources, {
    clock: () => now,
    random: () => opts.random ?? 0,
    log: logger.log,
  });
  return {
    pool,
    logger,
    advance: (ms: number) => (now += ms),
    now: () => now,
  };
}

async function labelsOf(pool: PoolTokenProvider, n: number, ok = true): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const lease = await pool.acquire();
    out.push(lease.label);
    if (ok) lease.release({ ok: true, remaining: 4000, resetAt: iso(T0 + 3_600_000) });
  }
  return out;
}

async function rejection(p: Promise<unknown>): Promise<WrappedError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof WrappedError) return e;
    throw e;
  }
  throw new Error('expected a rejection');
}

describe('PoolTokenProvider: rotation', () => {
  it('rotates round-robin across 3 sources from the random start index', async () => {
    expect(await labelsOf(pool3({ random: 0 }).pool, 6)).toEqual([
      'pat#1',
      'pat#2',
      'pat#3',
      'pat#1',
      'pat#2',
      'pat#3',
    ]);
    expect(await labelsOf(pool3({ random: 0.5 }).pool, 3)).toEqual(['pat#2', 'pat#3', 'pat#1']);
    expect(await labelsOf(pool3({ random: 0.99999 }).pool, 2)).toEqual(['pat#3', 'pat#1']);
  });
});

describe('PoolTokenProvider: health', () => {
  it('a 401 disables one source for good (logged once, suffix only)', async () => {
    const { pool, logger } = pool3();
    const first = await pool.acquire();
    first.release({ ok: false, reason: 'unauthorized', status: 401 });
    first.release({ ok: false, reason: 'unauthorized', status: 401 }); // double release ignored
    expect(await labelsOf(pool, 4)).toEqual(['pat#2', 'pat#3', 'pat#2', 'pat#3']);
    expect(pool.snapshot()[0]).toMatchObject({ label: 'pat#1', disabled: true });
    const disabledLogs = logger.lines.filter((l) => l.event === 'token_disabled');
    expect(disabledLogs).toHaveLength(1);
    expect(disabledLogs[0]!.fields.source).toBe(`pat#1…${TOKENS[0].slice(-4)}`);
  });

  it('a 403 with retry-after cools a source down and later revives it', async () => {
    const { pool, advance } = pool3();
    const first = await pool.acquire();
    expect(first.label).toBe('pat#1');
    first.release({ ok: false, reason: 'rate-limited', status: 403, retryAfterSeconds: 120 });

    expect(await labelsOf(pool, 4)).toEqual(['pat#2', 'pat#3', 'pat#2', 'pat#3']);
    expect(pool.snapshot()[0]!.coolDownUntil).toBe(T0 + 120_000);

    advance(119_000);
    expect(await labelsOf(pool, 2)).toEqual(['pat#2', 'pat#3']);
    advance(1_000);
    expect(await labelsOf(pool, 3)).toEqual(['pat#1', 'pat#2', 'pat#3']);
  });
});

describe('PoolTokenProvider: exhaustion', () => {
  it('all sources exhausted → RATE_LIMITED with retryAfter = min(resetAt) − now', async () => {
    const { pool, logger } = pool3();
    const resets = [T0 + 900_000, T0 + 300_500, T0 + 1_800_000];
    for (const reset of resets) {
      (await pool.acquire()).release({ ok: true, remaining: 3, resetAt: iso(reset) });
    }
    const err = await rejection(pool.acquire());
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.httpStatus).toBe(429);
    expect(err.retryAfter).toBe(301); // 300.5 s, rounded up
    expect(logger.lines.some((l) => l.event === 'token_pool_exhausted')).toBe(true);
  });
});

describe('PoolTokenProvider: sources that can re-mint', () => {
  it('an App source is invalidated on the first 401 and disabled on the second', async () => {
    const invalidate = vi.fn();
    const app: TokenSource = {
      label: 'app',
      getToken: () => Promise.resolve('ghs_x'.repeat(8)),
      invalidate,
    };
    const pool = new PoolTokenProvider([app], { clock: () => T0, log: captureLogger().log });
    (await pool.acquire()).release({ ok: false, reason: 'unauthorized', status: 401 });
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(pool.snapshot()[0]!.disabled).toBe(false);
    (await pool.acquire()).release({ ok: false, reason: 'unauthorized', status: 401 });
    expect(pool.snapshot()[0]!.disabled).toBe(true);
  });
});

describe('tokenHint / StaticTokenSource', () => {
  it('shows only the label and the last 4 characters', () => {
    expect(tokenHint('pat#1', TOKENS[0])).toBe('pat#1…AAA1');
    expect(tokenHint('pat#1', 'short')).toBe('pat#1…****');
  });

  it('does not expose the token when serialized', () => {
    const s = new StaticTokenSource('pat#1', TOKENS[0]);
    expect(JSON.stringify(s)).toBe('{"label":"pat#1"}');
    expect(Object.keys(s)).toEqual(['label']);
  });
});

describe('env wiring', () => {
  it('adds the App source when all three App variables are set', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    const sources = createTokenSourcesFromEnv({
      GITHUB_TOKENS: TOKENS[0],
      GITHUB_APP_CLIENT_ID: 'Iv23liTEST',
      GITHUB_APP_INSTALLATION_ID: '12345',
      GITHUB_APP_PRIVATE_KEY_BASE64: Buffer.from(pem).toString('base64'),
    });
    expect(sources.map((s) => s.label)).toEqual(['pat#1', 'app']);
    expect(typeof sources[1]!.invalidate).toBe('function');
  });
});
