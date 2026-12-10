import { describe, expect, it } from 'vitest';

import {
  FINAL_YEAR_TTL_SECONDS,
  TARGET_YEAR,
  WRAPPED_FRESH_TTL_SECONDS,
  WRAPPED_HARD_TTL_SECONDS,
} from '@/config/app';
import * as year from '@/config/year';
import { withYear } from '@/config/year';

// Date-specific cases pin the year with withYear(2026) so the suite stays green
// when TARGET_YEAR is bumped (P18 rollover dry-run).
const y26 = withYear(2026);
const at = (iso: string) => new Date(iso);
const IN_PROGRESS_TTL = {
  freshSeconds: WRAPPED_FRESH_TTL_SECONDS,
  hardSeconds: WRAPPED_HARD_TTL_SECONDS,
};

describe('yearBounds', () => {
  it('covers the whole UTC year', () => {
    expect(y26.yearBounds()).toEqual({
      year: 2026,
      from: '2026-01-01T00:00:00Z',
      to: '2026-12-31T23:59:59Z',
      daysInYear: 365,
    });
  });

  it('handles the 2028 leap year (366 days)', () => {
    const y28 = withYear(2028);
    expect(y28.yearBounds()).toEqual({
      year: 2028,
      from: '2028-01-01T00:00:00Z',
      to: '2028-12-31T23:59:59Z',
      daysInYear: 366,
    });
    expect(withYear(2027).yearBounds().daysInYear).toBe(365);
  });

  it('rejects invalid years', () => {
    expect(() => withYear(26.5)).toThrow(RangeError);
    expect(() => withYear(Number.NaN)).toThrow(RangeError);
  });
});

describe('now = 2026-12-10 (in progress)', () => {
  const now = at('2026-12-10T12:34:56.789Z');

  it('status, window, label, ttl', () => {
    expect(y26.yearStatus(now)).toBe('in-progress');
    expect(y26.queryWindow(now)).toEqual({
      from: '2026-01-01T00:00:00Z',
      to: '2026-12-10T12:34:56Z',
    });
    expect(y26.yearLabel(y26.queryWindow(now).to, now)).toBe('2026 so far · through Dec 10');
    expect(y26.cacheTtl(now)).toEqual({ status: 'in-progress', ...IN_PROGRESS_TTL });
  });

  it('formats the date in the given locale, in UTC', () => {
    expect(y26.yearLabel('2026-12-10T23:30:00Z', now, 'de-DE')).toBe(
      '2026 so far · through 10. Dez.',
    );
    // 23:30Z is still Dec 10 in UTC, whatever the host timezone.
    expect(y26.yearLabel(new Date('2026-12-10T23:30:00Z'), now)).toBe(
      '2026 so far · through Dec 10',
    );
  });

  it('accepts env-derived in-progress TTL overrides', () => {
    expect(y26.cacheTtl(now, { freshSeconds: 60, hardSeconds: 120 })).toEqual({
      status: 'in-progress',
      freshSeconds: 60,
      hardSeconds: 120,
    });
  });
});

describe('now = 2026-12-31T23:59Z (last minute, still in progress)', () => {
  const now = at('2026-12-31T23:59:00Z');

  it('status, window, label, ttl', () => {
    expect(y26.yearStatus(now)).toBe('in-progress');
    expect(y26.queryWindow(now).to).toBe('2026-12-31T23:59:00Z');
    expect(y26.yearLabel(now, now)).toBe('2026 so far · through Dec 31');
    expect(y26.cacheTtl(now).status).toBe('in-progress');
  });

  it('is complete one second after the last second', () => {
    expect(y26.yearStatus(at('2026-12-31T23:59:59.999Z'))).toBe('in-progress');
    expect(y26.yearStatus(at('2027-01-01T00:00:00.000Z'))).toBe('complete');
  });
});

describe('now = 2027-01-01 (complete)', () => {
  const now = at('2027-01-01T00:00:00Z');

  it('status, window, ttl', () => {
    expect(y26.yearStatus(now)).toBe('complete');
    expect(y26.queryWindow(now)).toEqual({
      from: '2026-01-01T00:00:00Z',
      to: '2026-12-31T23:59:59Z',
    });
    expect(y26.cacheTtl(now)).toEqual({
      status: 'complete',
      freshSeconds: FINAL_YEAR_TTL_SECONDS,
      hardSeconds: FINAL_YEAR_TTL_SECONDS,
    });
    expect(FINAL_YEAR_TTL_SECONDS).toBe(30 * 86_400);
  });

  it('labels full-year data as the plain year', () => {
    expect(y26.yearLabel(y26.queryWindow(now).to, now)).toBe('2026');
  });

  it('keeps "so far" for a snapshot taken before year end', () => {
    expect(y26.yearLabel('2026-12-30T10:00:00Z', now)).toBe('2026 so far · through Dec 30');
  });
});

describe('now = 2025-06-01 (upcoming)', () => {
  const now = at('2025-06-01T00:00:00Z');

  it('status, window, ttl', () => {
    expect(y26.yearStatus(now)).toBe('upcoming');
    // Never sends to < from.
    expect(y26.queryWindow(now)).toEqual({
      from: '2026-01-01T00:00:00Z',
      to: '2026-01-01T00:00:00Z',
    });
    expect(y26.cacheTtl(now)).toEqual({ status: 'upcoming', ...IN_PROGRESS_TTL });
  });
});

describe('withYear(2028) leap year', () => {
  const y28 = withYear(2028);

  it('labels Feb 29 and finishes on Dec 31', () => {
    const feb29 = at('2028-02-29T15:00:00Z');
    expect(y28.yearStatus(feb29)).toBe('in-progress');
    expect(y28.yearLabel(feb29, feb29)).toBe('2028 so far · through Feb 29');
    const after = at('2029-01-01T00:00:00Z');
    expect(y28.yearStatus(after)).toBe('complete');
    expect(y28.yearLabel(y28.queryWindow(after).to, after)).toBe('2028');
  });
});

describe('default exports', () => {
  it('are bound to TARGET_YEAR', () => {
    const ref = withYear(TARGET_YEAR);
    expect(year.yearBounds()).toEqual(ref.yearBounds());
    const mid = new Date(Date.UTC(TARGET_YEAR, 5, 15));
    expect(year.yearStatus(mid)).toBe('in-progress');
    expect(year.queryWindow(mid)).toEqual(ref.queryWindow(mid));
    expect(year.yearLabel(mid, mid)).toBe(ref.yearLabel(mid, mid));
    expect(year.cacheTtl(mid)).toEqual(ref.cacheTtl(mid));
  });

  it('withYear does not change the defaults', () => {
    withYear(TARGET_YEAR + 2);
    expect(year.yearBounds().year).toBe(TARGET_YEAR);
  });

  it('throws on invalid dates instead of guessing', () => {
    expect(() => year.yearStatus(new Date('nope'))).toThrow(RangeError);
    expect(() => year.yearLabel('nope', new Date(Date.UTC(TARGET_YEAR, 1, 1)))).toThrow(RangeError);
  });
});
