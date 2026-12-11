import { describe, expect, it } from 'vitest';

import { computeWrappedStats } from '@/core/compute';
import { parseWrappedStats, safeParseWrappedStats } from '@/core/schema';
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
});
