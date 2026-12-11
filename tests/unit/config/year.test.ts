import { describe, expect, it } from 'vitest';

import {
  FINAL_YEAR_TTL_SECONDS,
  WRAPPED_FRESH_TTL_SECONDS,
  WRAPPED_HARD_TTL_SECONDS,
} from '@/config/app';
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
