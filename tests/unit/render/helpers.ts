import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { TARGET_YEAR } from '@/config/app';
import { computeWrappedStats } from '@/core/compute';
import type { RawGraphQLEnvelope } from '@/core/raw';
import type { WrappedStats } from '@/core/types';

const DIR = path.join(process.cwd(), 'fixtures', 'github');
/** Year complete: frames never depend on today's date. */
export const FIXED_NOW = new Date(Date.UTC(TARGET_YEAR + 1, 0, 1, 12));

export function fixtureStats(name: string, now = FIXED_NOW): WrappedStats {
  const env = JSON.parse(
    readFileSync(path.join(DIR, `${name}.json`), 'utf8'),
  ) as RawGraphQLEnvelope;
  return computeWrappedStats(env.data!, { year: TARGET_YEAR, now });
}

/** Every fixture that computes to a User (excludes org/missing). */
export function userFixtures(): string[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -5))
    .filter((n) => n !== 'fixture-org' && n !== 'fixture-missing')
    .sort();
}
