import { describe, expect, it } from 'vitest';

import { computeWrappedStats } from '@/core/compute';
import { parseWrappedStats, safeParseWrappedStats, WrappedStatsSchema } from '@/core/schema';
import { ARCHETYPE_IDS, SCHEMA_VERSION } from '@/core/types';

import { endOfYear, makeRaw, repo } from './helpers';

const valid = computeWrappedStats(
  makeRaw({
    year: 2026,
    days: { '2026-03-03': 12 },
    repos: [repo('me/a', 12, { langs: { Go: 1 } })],
  }),
  { year: 2026, now: endOfYear(2026) },
);

describe('WrappedStatsSchema', () => {
  it('accepts computed stats and round-trips through JSON', () => {
    expect(parseWrappedStats(JSON.parse(JSON.stringify(valid)))).toEqual(valid);
    expect(safeParseWrappedStats(valid)).toEqual(valid);
    expect(SCHEMA_VERSION).toBe(1);
    expect(ARCHETYPE_IDS).toHaveLength(10);
  });

  it('treats other schema versions as invalid', () => {
    expect(safeParseWrappedStats({ ...valid, schemaVersion: 0 })).toBeNull();
    expect(safeParseWrappedStats({ ...valid, schemaVersion: 2 })).toBeNull();
    expect(safeParseWrappedStats(null)).toBeNull();
    expect(safeParseWrappedStats('nope')).toBeNull();
    expect(() => parseWrappedStats({})).toThrow();
  });

  it('checks calendar lengths against the year', () => {
    const leap = { ...valid, year: 2028 };
    expect(safeParseWrappedStats(leap)).toBeNull();
    const short = {
      ...valid,
      calendar: { ...valid.calendar, levels: valid.calendar.levels.slice(1).concat([0, 0]) },
    };
    expect(WrappedStatsSchema.safeParse(short).success).toBe(false);
    const levels = {
      ...valid,
      calendar: { ...valid.calendar, levels: valid.calendar.levels.slice(1) },
    };
    expect(WrappedStatsSchema.safeParse(levels).success).toBe(false);
  });

  it('rejects out-of-range and malformed fields', () => {
    expect(
      safeParseWrappedStats({ ...valid, periodStart: '2026-12-31', periodEnd: '2026-01-01' }),
    ).toBeNull();
    expect(safeParseWrappedStats({ ...valid, periodEnd: '2026-13-01' })).toBeNull();
    expect(safeParseWrappedStats({ ...valid, generatedAt: 'yesterday' })).toBeNull();
    expect(safeParseWrappedStats({ ...valid, dataScope: 'private' })).toBeNull();
    expect(
      safeParseWrappedStats({ ...valid, rhythm: { ...valid.rhythm, weekendShare: 1.2 } }),
    ).toBeNull();
    expect(
      safeParseWrappedStats({ ...valid, totals: { ...valid.totals, commits: -1 } }),
    ).toBeNull();
    expect(
      safeParseWrappedStats({ ...valid, archetype: { ...valid.archetype, id: 'wizard' } }),
    ).toBeNull();
    expect(
      safeParseWrappedStats({
        ...valid,
        languages: { ...valid.languages, top: [{ name: 'Go', color: 'blue', share: 1 }] },
      }),
    ).toBeNull();
  });

  it('strips unknown keys', () => {
    const parsed = parseWrappedStats({ ...valid, extra: true });
    expect('extra' in parsed).toBe(false);
  });
});
