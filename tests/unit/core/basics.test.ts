import { describe, expect, it } from 'vitest';

import { periodOf } from '@/core/dates';
import { assertValidLogin, isValidLogin, normalizeLogin, parseLoginInput } from '@/core/username';

describe('dates', () => {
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
});

describe('username', () => {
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
