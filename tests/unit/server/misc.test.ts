import { describe, expect, it } from 'vitest';
import { REDACTED, sanitizeFields } from '@/server/log';
import { clientIpFrom } from '@/server/ratelimit';

describe('ratelimit', () => {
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
});
