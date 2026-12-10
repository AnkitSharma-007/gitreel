import { describe, expect, it } from 'vitest';

import {
  dateKeyOfIndex,
  dayIndexInYear,
  monthOfIndex,
  parseDateKey,
  periodOf,
  toDateKey,
  weekdayOfKey,
} from '@/core/dates';
import {
  isTransientErrorCode,
  isWrappedError,
  isWrappedErrorCode,
  WRAPPED_ERROR_CODES,
  WRAPPED_ERROR_STATUS,
  WrappedError,
} from '@/core/errors';
import {
  assertValidLogin,
  isValidLogin,
  LOGIN_MAX_LENGTH,
  normalizeLogin,
  parseLoginInput,
} from '@/core/username';

describe('dates', () => {
  it('parses and formats date keys', () => {
    expect(parseDateKey('2026-03-01')).toBe(Date.UTC(2026, 2, 1));
    expect(parseDateKey('2026-02-30')).toBeNaN();
    expect(parseDateKey('2026-3-1')).toBeNaN();
    expect(toDateKey(Date.UTC(2026, 11, 31, 23, 59))).toBe('2026-12-31');
    expect(weekdayOfKey('2026-12-10')).toBe(4);
  });

  it('maps day-of-year indices both ways', () => {
    expect(dayIndexInYear('2026-01-01', 2026)).toBe(0);
    expect(dayIndexInYear('2026-12-31', 2026)).toBe(364);
    expect(dayIndexInYear('2028-12-31', 2028)).toBe(365);
    expect(dayIndexInYear('2025-12-31', 2026)).toBe(-1);
    expect(dayIndexInYear('garbage', 2026)).toBe(-1);
    expect(dateKeyOfIndex(2028, 59)).toBe('2028-02-29');
    expect(monthOfIndex(2026, 31)).toBe(1);
  });

  it('derives the period from now and the account creation date', () => {
    const mid = periodOf(2026, new Date('2026-06-15T23:00:00Z'), '2019-01-01T00:00:00Z');
    expect(mid).toMatchObject({
      periodStart: '2026-01-01',
      periodEnd: '2026-06-15',
      startIndex: 0,
      endIndex: 165,
      elapsedDays: 166,
      isYearComplete: false,
      daysInYear: 365,
    });

    const newbie = periodOf(2026, new Date('2027-02-01T00:00:00Z'), '2026-09-14T17:00:00Z');
    expect(newbie).toMatchObject({
      periodStart: '2026-09-14',
      periodEnd: '2026-12-31',
      isYearComplete: true,
    });
    expect(newbie.elapsedDays).toBe(109);
  });

  it('clamps degenerate periods to at least one day', () => {
    const upcoming = periodOf(2027, new Date('2026-12-10T00:00:00Z'), '2015-01-01T00:00:00Z');
    expect(upcoming).toMatchObject({
      periodStart: '2027-01-01',
      periodEnd: '2027-01-01',
      elapsedDays: 1,
    });
    const future = periodOf(2026, new Date('2026-03-01T00:00:00Z'), '2026-05-01T00:00:00Z');
    expect(future).toMatchObject({
      periodStart: '2026-03-01',
      periodEnd: '2026-03-01',
      elapsedDays: 1,
    });
    const badCreated = periodOf(2026, new Date('2026-03-01T00:00:00Z'), 'nope');
    expect(badCreated.periodStart).toBe('2026-01-01');
    expect(() => periodOf(2026, new Date(Number.NaN), '2020-01-01T00:00:00Z')).toThrow(RangeError);
    expect(() => periodOf(1900, new Date('2026-03-01T00:00:00Z'), '2020-01-01T00:00:00Z')).toThrow(
      RangeError,
    );
  });
});

describe('errors', () => {
  it('maps every code to its HTTP status', () => {
    expect(WRAPPED_ERROR_STATUS).toEqual({
      INVALID_USERNAME: 400,
      NOT_FOUND: 404,
      IS_ORGANIZATION: 422,
      RATE_LIMITED: 429,
      UPSTREAM_TIMEOUT: 504,
      UPSTREAM_ERROR: 502,
    });
    for (const code of WRAPPED_ERROR_CODES) {
      const e = new WrappedError(code);
      expect(e.httpStatus).toBe(WRAPPED_ERROR_STATUS[code]);
      expect(e.message).toBe(code);
      expect(e.name).toBe('WrappedError');
      expect(e.toPayload()).toEqual({ code });
    }
  });

  it('rounds retryAfter up and exposes it in the payload', () => {
    const cause = new Error('boom');
    const e = new WrappedError('RATE_LIMITED', {
      retryAfter: 899.2,
      message: 'pool exhausted',
      cause,
    });
    expect(e.retryAfter).toBe(900);
    expect(e.message).toBe('pool exhausted');
    expect(e.cause).toBe(cause);
    expect(e.toPayload()).toEqual({ code: 'RATE_LIMITED', retryAfter: 900 });
    expect(new WrappedError('RATE_LIMITED', { retryAfter: -5 }).retryAfter).toBe(0);
    expect(new WrappedError('RATE_LIMITED', { retryAfter: Number.NaN }).retryAfter).toBeUndefined();
  });

  it('has type guards', () => {
    expect(isWrappedError(new WrappedError('NOT_FOUND'))).toBe(true);
    expect(isWrappedError(new Error('x'))).toBe(false);
    expect(isWrappedErrorCode('NOT_FOUND')).toBe(true);
    expect(isWrappedErrorCode('toString')).toBe(false);
    expect(isWrappedErrorCode(4)).toBe(false);
    expect(WRAPPED_ERROR_CODES.filter(isTransientErrorCode)).toEqual([
      'RATE_LIMITED',
      'UPSTREAM_TIMEOUT',
      'UPSTREAM_ERROR',
    ]);
  });
});

describe('username', () => {
  it.each(['a', 'torvalds', 'Octo-Cat', 'a1-b2-c3', 'x'.repeat(LOGIN_MAX_LENGTH), '0day'])(
    'accepts %s',
    (login) => expect(isValidLogin(login)).toBe(true),
  );

  it.each([
    '',
    '-bad-',
    'bad-',
    '-bad',
    'a--b',
    'x'.repeat(40),
    'a_b',
    'a.b',
    '../etc',
    'a b',
    'ünï',
  ])('rejects %j', (login) => expect(isValidLogin(login)).toBe(false));

  it('rejects non-strings and throws INVALID_USERNAME on assert', () => {
    expect(isValidLogin(undefined)).toBe(false);
    expect(assertValidLogin('Octo')).toBe('Octo');
    expect(() => assertValidLogin('-bad-')).toThrow(
      expect.objectContaining({ code: 'INVALID_USERNAME', httpStatus: 400 }),
    );
  });

  it('normalizes and parses typed input', () => {
    expect(normalizeLogin('Octo-Cat')).toBe('octo-cat');
    expect(parseLoginInput('  @Octo-Cat ')).toBe('Octo-Cat');
    expect(parseLoginInput('https://github.com/torvalds/')).toBe('torvalds');
    expect(parseLoginInput('github.com/torvalds')).toBe('torvalds');
    expect(parseLoginInput('http://www.GitHub.com/a-b')).toBe('a-b');
    expect(parseLoginInput('https://github.com/torvalds/linux')).toBeNull();
    expect(parseLoginInput('nope!')).toBeNull();
  });
});
