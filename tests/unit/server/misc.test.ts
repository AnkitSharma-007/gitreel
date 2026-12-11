import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDataBinding, dataModeFromEnv, FIXTURE_TOKENS } from '@/server/data-source';
import { createLogger, REDACTED, sanitizeFields } from '@/server/log';
import {
  clientIpFrom,
  createRateLimiter,
  hashClientIp,
  rateLimitPerMinuteFromEnv,
} from '@/server/ratelimit';
import { captureLogger } from './helpers';

describe('dataModeFromEnv', () => {
  it('explicit mode wins, else credentials decide', () => {
    expect(dataModeFromEnv({ GITHUB_DATA_MODE: 'live' })).toBe('live');
    expect(dataModeFromEnv({ GITHUB_DATA_MODE: 'FIXTURES', GITHUB_TOKENS: 'x' })).toBe('fixtures');
    expect(dataModeFromEnv({})).toBe('fixtures');
    expect(dataModeFromEnv({ GITHUB_TOKENS: '  ' })).toBe('fixtures');
    expect(dataModeFromEnv({ GITHUB_TOKENS: 'tok' })).toBe('live');
    expect(dataModeFromEnv({ GITHUB_DATA_MODE: 'bogus', GITHUB_APP_CLIENT_ID: 'Iv1' })).toBe(
      'live',
    );
  });

  it('fixtures binding: FixtureSource + a token provider that is never used', async () => {
    const b = await createDataBinding('fixtures');
    expect(b.source.kind).toBe('fixtures');
    expect(b.tokens).toBe(FIXTURE_TOKENS);
    await expect(FIXTURE_TOKENS.acquire()).rejects.toThrow('no GitHub tokens');
  });
});

describe('createDataBinding (live)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('builds LiveGitHubSource with the shared pool', async () => {
    vi.stubEnv('GITHUB_TOKENS', 'github_pat_FAKE_FOR_TESTS_0000000000');
    vi.stubEnv('GITHUB_APP_CLIENT_ID', '');
    vi.stubEnv('GITHUB_APP_INSTALLATION_ID', '');
    vi.stubEnv('GITHUB_APP_PRIVATE_KEY_BASE64', '');
    const b = await createDataBinding('live', () => {});
    expect(b.source.kind).toBe('live');
    expect(b.tokens.scope).toBe('public');
  });
});

describe('ratelimit', () => {
  it('passes, or converts reset into whole retryAfter seconds', async () => {
    const seen: string[] = [];
    const l = createRateLimiter(
      {
        limit: async (id) => {
          seen.push(id);
          return id === hashClientIp('203.0.113.9')
            ? { success: false, reset: 10_500 }
            : { success: true, reset: 0 };
        },
      },
      { clock: () => 1_000 },
    );
    expect(await l.limit('198.51.100.1')).toEqual({ success: true, retryAfter: 0 });
    expect(await l.limit('203.0.113.9')).toEqual({ success: false, retryAfter: 10 });
    // The raw IP never reaches the backend.
    expect(seen.some((s) => s.includes('.'))).toBe(false);
    expect(seen[0]).toMatch(/^[0-9a-f]{16}$/);
  });

  it('fails open when the backend errors', async () => {
    const { log, lines } = captureLogger();
    const l = createRateLimiter({ limit: () => Promise.reject(new Error('down')) }, { log });
    expect(await l.limit('203.0.113.9')).toEqual({ success: true, retryAfter: 0 });
    expect(lines[0]?.event).toBe('ratelimit_unavailable');
    expect(JSON.stringify(lines)).not.toContain('203.0.113.9');
  });

  it('retryAfter is at least 1 s', async () => {
    const l = createRateLimiter(
      { limit: async () => ({ success: false, reset: 0 }) },
      { clock: () => 5_000 },
    );
    expect((await l.limit('x')).retryAfter).toBe(1);
  });

  it('reads RATE_LIMIT_UNCACHED_PER_MIN', () => {
    expect(rateLimitPerMinuteFromEnv(undefined)).toBe(20);
    expect(rateLimitPerMinuteFromEnv('5')).toBe(5);
    expect(rateLimitPerMinuteFromEnv('0')).toBe(20);
    expect(rateLimitPerMinuteFromEnv('x')).toBe(20);
  });

  it('clientIpFrom reads x-forwarded-for, then x-real-ip', () => {
    expect(clientIpFrom(new Headers({ 'x-forwarded-for': '203.0.113.1, 10.0.0.1' }))).toBe(
      '203.0.113.1',
    );
    expect(clientIpFrom(new Headers({ 'x-real-ip': '203.0.113.2' }))).toBe('203.0.113.2');
    expect(clientIpFrom(new Headers())).toBeNull();
  });
});

describe('log', () => {
  it('redacts secret-looking and PII-looking fields', () => {
    const out = sanitizeFields({
      login: 'octocat',
      token: 'ghp_x',
      GITHUB_TOKENS: 'a,b',
      authorization: 'Bearer x',
      privateKey: 'pem',
      ip: '203.0.113.1',
      userAgent: 'curl',
      error: new Error('boom'),
      skip: undefined,
    });
    expect(out).toEqual({
      login: 'octocat',
      token: REDACTED,
      GITHUB_TOKENS: REDACTED,
      authorization: REDACTED,
      privateKey: REDACTED,
      ip: REDACTED,
      userAgent: REDACTED,
      error: 'boom',
    });
  });

  it('prints one JSON line per call on the matching console method', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = createLogger('test');
    log('info', 'a', { n: 1 });
    log('warn', 'b');
    log('error', 'c', { secret: 's' });
    expect(JSON.parse(info.mock.calls[0]![0] as string)).toEqual({
      level: 'info',
      scope: 'test',
      event: 'a',
      n: 1,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]![0]).toContain(REDACTED);
    vi.restoreAllMocks();
  });
});
