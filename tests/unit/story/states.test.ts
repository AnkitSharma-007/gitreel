import { describe, expect, it } from 'vitest';
import type { WrappedErrorCode } from '@/core/errors';
import {
  DEFAULT_RETRY_AFTER,
  errorOutcome,
  isTransientOutcome,
  outcomeOf,
  type LookupResult,
} from '@/components/states/outcome';
import { fixtureStats } from '../copy/helpers';

function fail(login: string, code: WrappedErrorCode, retryAfter?: number): LookupResult {
  return { ok: false, login, error: retryAfter === undefined ? { code } : { code, retryAfter } };
}

describe('outcome mapping', () => {
  it('maps every error code and the low-activity path', () => {
    const polyglot = fixtureStats('fixture-polyglot');
    const zero = fixtureStats('fixture-zero');
    expect(outcomeOf({ ok: true, login: 'fixture-polyglot', stats: polyglot }).kind).toBe('story');
    expect(outcomeOf({ ok: true, login: 'fixture-zero', stats: zero }).kind).toBe('low-activity');
    expect(outcomeOf(fail('-bad-', 'INVALID_USERNAME')).kind).toBe('invalid-username');
    expect(outcomeOf(fail('fixture-missing', 'NOT_FOUND')).kind).toBe('not-found');
    expect(outcomeOf(fail('fixture-org', 'IS_ORGANIZATION')).kind).toBe('organization');
    expect(outcomeOf(fail('fixture-ratelimited', 'RATE_LIMITED', 900))).toEqual({
      kind: 'rate-limited',
      login: 'fixture-ratelimited',
      retryAfter: 900,
    });
    expect(outcomeOf(fail('x', 'RATE_LIMITED'))).toMatchObject({ retryAfter: DEFAULT_RETRY_AFTER });
    expect(outcomeOf(fail('x', 'UPSTREAM_TIMEOUT'))).toMatchObject({
      kind: 'upstream-error',
      code: 'UPSTREAM_TIMEOUT',
    });
    expect(outcomeOf(fail('x', 'UPSTREAM_ERROR'))).toMatchObject({ kind: 'upstream-error' });
  });

  it('only rate-limited and upstream errors are transient (never ISR-cached)', () => {
    const transient = (['RATE_LIMITED', 'UPSTREAM_TIMEOUT', 'UPSTREAM_ERROR'] as const).map((c) =>
      isTransientOutcome(errorOutcome('x', c, 1)),
    );
    expect(transient).toEqual([true, true, true]);
    for (const c of ['INVALID_USERNAME', 'NOT_FOUND', 'IS_ORGANIZATION'] as const) {
      expect(isTransientOutcome(errorOutcome('x', c))).toBe(false);
    }
  });
});
