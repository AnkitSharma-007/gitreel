import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { WrappedError } from '@/core/errors';
import type { TokenSource } from '@/server/contracts';
import {
  createPoolTokenProviderFromEnv,
  createTokenSourcesFromEnv,
  DEFAULT_COOLDOWN_SECONDS,
  MIN_REMAINING,
  parseTokenList,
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

  it('is public scope and hands out the right token per label', async () => {
    const { pool } = pool3();
    expect(pool.scope).toBe('public');
    const lease = await pool.acquire();
    expect(lease).toMatchObject({ label: 'pat#1', token: TOKENS[0] });
  });

  it('honors exclude', async () => {
    const { pool } = pool3();
    const lease = await pool.acquire({ exclude: ['pat#1', 'pat#2'] });
    expect(lease.label).toBe('pat#3');
    const err = await rejection(pool.acquire({ exclude: ['pat#1', 'pat#2', 'pat#3'] }));
    expect(err.code).toBe('RATE_LIMITED');
  });

  it('rejects an empty pool and duplicate labels', () => {
    expect(() => new PoolTokenProvider([])).toThrow(/at least one/);
    expect(() => new PoolTokenProvider([staticSource('a', 'x'), staticSource('a', 'y')])).toThrow(
      /unique/,
    );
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

  it('a 429 without retry-after cools down for 60 s', async () => {
    const { pool, advance } = pool3();
    (await pool.acquire()).release({ ok: false, reason: 'rate-limited', status: 429 });
    expect(pool.snapshot()[0]!.coolDownUntil).toBe(T0 + DEFAULT_COOLDOWN_SECONDS * 1_000);
    advance(DEFAULT_COOLDOWN_SECONDS * 1_000);
    expect((await pool.acquire({ exclude: ['pat#2', 'pat#3'] })).label).toBe('pat#1');
  });

  it(`skips a source with remaining < ${MIN_REMAINING} until its resetAt`, async () => {
    const { pool, advance } = pool3();
    (await pool.acquire()).release({ ok: true, remaining: 49, resetAt: iso(T0 + 600_000) });
    expect(await labelsOf(pool, 2)).toEqual(['pat#2', 'pat#3']);
    expect(pool.snapshot()[0]).toMatchObject({ remaining: 49, resetAt: T0 + 600_000 });
    advance(600_000);
    expect(pool.snapshot()[0]).toMatchObject({ remaining: null, resetAt: null });
    expect(await labelsOf(pool, 1)).toEqual(['pat#1']);
  });

  it('remaining exactly 50 is still healthy', async () => {
    const { pool } = pool3();
    (await pool.acquire()).release({ ok: true, remaining: 50, resetAt: iso(T0 + 600_000) });
    expect(await labelsOf(pool, 3)).toEqual(['pat#2', 'pat#3', 'pat#1']);
  });

  it('timeouts and upstream errors leave health alone but record header rates', async () => {
    const { pool } = pool3();
    (await pool.acquire()).release({ ok: false, reason: 'timeout' });
    (await pool.acquire()).release({
      ok: false,
      reason: 'upstream',
      status: 502,
      rate: { remaining: 10, resetAt: iso(T0 + 60_000) },
    });
    const snap = pool.snapshot();
    expect(snap[0]).toMatchObject({ disabled: false, coolDownUntil: 0, remaining: null });
    expect(snap[1]).toMatchObject({ remaining: 10 });
    expect(await labelsOf(pool, 2)).toEqual(['pat#3', 'pat#1']);
  });

  it('ignores a non-finite remaining (no rate info)', async () => {
    const { pool } = pool3();
    (await pool.acquire()).release({ ok: true, remaining: Number.NaN, resetAt: '' });
    expect(pool.snapshot()[0]).toMatchObject({ remaining: null, resetAt: null });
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

  it('mixes cooldowns and resets: the earliest recovery wins', async () => {
    const { pool } = pool3();
    (await pool.acquire()).release({ ok: false, reason: 'rate-limited', retryAfterSeconds: 45 });
    (await pool.acquire()).release({ ok: true, remaining: 0, resetAt: iso(T0 + 600_000) });
    (await pool.acquire()).release({ ok: false, reason: 'unauthorized', status: 401 });
    expect((await rejection(pool.acquire())).retryAfter).toBe(45);
  });

  it('all disabled → RATE_LIMITED with a 60 s retryAfter', async () => {
    const { pool } = pool3();
    for (let i = 0; i < 3; i++) {
      (await pool.acquire()).release({ ok: false, reason: 'unauthorized', status: 401 });
    }
    const err = await rejection(pool.acquire());
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.retryAfter).toBe(60);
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

  it('a success resets the 401 counter', async () => {
    const app: TokenSource = {
      label: 'app',
      getToken: () => Promise.resolve('t'.repeat(40)),
      invalidate: () => {},
    };
    const pool = new PoolTokenProvider([app], { clock: () => T0, log: captureLogger().log });
    (await pool.acquire()).release({ ok: false, reason: 'unauthorized' });
    (await pool.acquire()).release({ ok: true, remaining: 4000, resetAt: iso(T0 + 1e6) });
    (await pool.acquire()).release({ ok: false, reason: 'unauthorized' });
    expect(pool.snapshot()[0]!.disabled).toBe(false);
  });

  it('a source whose getToken throws is cooled down and skipped', async () => {
    let now = T0;
    const logger = captureLogger();
    const broken: TokenSource = {
      label: 'app',
      getToken: () =>
        Promise.reject(Object.assign(new Error('mint failed (HTTP 401)'), { status: 401 })),
    };
    const pool = new PoolTokenProvider([broken, staticSource('pat#1', TOKENS[0])], {
      clock: () => now,
      random: () => 0,
      log: logger.log,
    });
    expect((await pool.acquire()).label).toBe('pat#1');
    expect(logger.lines.find((l) => l.event === 'token_source_unavailable')?.fields).toMatchObject({
      source: 'app',
      status: 401,
    });
    expect(pool.snapshot()[0]!.coolDownUntil).toBe(T0 + 60_000);
    now += 60_000;
    // Retried after the cooldown (fails again, falls through to the PAT).
    expect((await pool.acquire()).label).toBe('pat#1');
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
  it('parseTokenList trims, drops empties and dedupes', () => {
    expect(parseTokenList(undefined)).toEqual([]);
    expect(parseTokenList(' a , b,,a ,  ,c')).toEqual(['a', 'b', 'c']);
  });

  it('PATs only when the App variables are absent', () => {
    const logger = captureLogger();
    const sources = createTokenSourcesFromEnv(
      { GITHUB_TOKENS: `${TOKENS[0]}, ${TOKENS[1]}` },
      { log: logger.log },
    );
    expect(sources.map((s) => s.label)).toEqual(['pat#1', 'pat#2']);
    expect(logger.lines).toEqual([]);
  });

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

  it('skips a partial or invalid App config with a log line (no secrets)', () => {
    const logger = captureLogger();
    const partial = createTokenSourcesFromEnv(
      { GITHUB_TOKENS: TOKENS[0], GITHUB_APP_CLIENT_ID: 'Iv23liTEST' },
      { log: logger.log },
    );
    expect(partial.map((s) => s.label)).toEqual(['pat#1']);
    expect(logger.lines[0]).toMatchObject({
      event: 'github_app_config_incomplete',
      fields: { missing: ['GITHUB_APP_INSTALLATION_ID', 'GITHUB_APP_PRIVATE_KEY_BASE64'] },
    });

    const badKey = Buffer.from(
      '-----BEGIN PRIVATE KEY-----\nnotakey\n-----END PRIVATE KEY-----',
    ).toString('base64');
    const invalid = createTokenSourcesFromEnv(
      {
        GITHUB_APP_CLIENT_ID: 'Iv23liTEST',
        GITHUB_APP_INSTALLATION_ID: '12345',
        GITHUB_APP_PRIVATE_KEY_BASE64: badKey,
      },
      { log: logger.log },
    );
    expect(invalid).toEqual([]);
    expect(logger.lines[1]!.event).toBe('github_app_config_invalid');
    expect(logger.text()).not.toContain('notakey');
    expect(logger.text()).not.toContain(badKey);
  });

  it('createPoolTokenProviderFromEnv throws without any source', () => {
    expect(() => createPoolTokenProviderFromEnv({}, { log: captureLogger().log })).toThrow(
      /GITHUB_TOKENS/,
    );
    const pool = createPoolTokenProviderFromEnv({ GITHUB_TOKENS: TOKENS.join(',') });
    expect(pool.labels).toEqual(['pat#1', 'pat#2', 'pat#3']);
  });
});
