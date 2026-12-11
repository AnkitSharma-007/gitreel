import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { computeWrappedStats } from '@/core/compute';
import { isUserOwner, type RawGraphQLEnvelope, type RawUserOwner } from '@/core/raw';
import { parseWrappedStats } from '@/core/schema';

const dir = fileURLToPath(new URL('../../../fixtures/github/', import.meta.url));
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort();
const yearOf = (owner: RawUserOwner) => Number(owner.contributionsCollection.startedAt.slice(0, 4));

describe('fixture files', () => {
  it.each(files)('%s computes and parses cleanly (or maps to its error)', (file) => {
    const env = JSON.parse(readFileSync(join(dir, file), 'utf8')) as RawGraphQLEnvelope;
    const data = env.data!;
    if (!isUserOwner(data.owner)) {
      const code = data.owner == null ? 'NOT_FOUND' : 'IS_ORGANIZATION';
      expect(() => computeWrappedStats(data, { year: 2026, now: new Date() })).toThrow(
        expect.objectContaining({ code }),
      );
      return;
    }
    const year = yearOf(data.owner);
    for (const now of [new Date(Date.UTC(year, 5, 15)), new Date(Date.UTC(year + 1, 0, 2))]) {
      const stats = computeWrappedStats(data, { year, now });
      expect(() => parseWrappedStats(JSON.parse(JSON.stringify(stats)))).not.toThrow();
    }
  });
});
