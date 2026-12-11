import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { TARGET_YEAR } from '@/config/app';
import { computeWrappedStats } from '@/core/compute';
import { isWrappedError } from '@/core/errors';
import type { RawGraphQLEnvelope } from '@/core/raw';
import type { WrappedStats } from '@/core/types';

import ScenesClient from './_components/ScenesClient';

export const metadata: Metadata = {
  title: 'Scenes (dev)',
  robots: { index: false, follow: false },
};

const FIXTURE_DIR = path.join(process.cwd(), 'fixtures', 'github');
const FIXTURE_NAME = /^fixture-[a-z0-9-]+$/;
const DEFAULT_FIXTURE = 'fixture-polyglot';

/**
 * `?now=complete` (default: the year is over, so frames never change with the date),
 * `?now=mid` (mid-year, "so far" labels) or an ISO timestamp.
 */
function resolveNow(raw: string | undefined): Date {
  if (raw === 'mid') return new Date(Date.UTC(TARGET_YEAR, 5, 30, 12));
  if (raw && raw !== 'complete') {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date(Date.UTC(TARGET_YEAR + 1, 0, 1, 12));
}

async function listFixtures(): Promise<string[]> {
  const files = await readdir(FIXTURE_DIR);
  return files
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .filter((n) => FIXTURE_NAME.test(n))
    .sort();
}

async function loadStats(
  name: string,
  now: Date,
): Promise<{ stats: WrappedStats } | { error: string }> {
  try {
    const env = JSON.parse(
      await readFile(path.join(FIXTURE_DIR, `${name}.json`), 'utf8'),
    ) as RawGraphQLEnvelope;
    if (!env.data) throw new Error('fixture has no data');
    return { stats: computeWrappedStats(env.data, { year: TARGET_YEAR, now }) };
  } catch (e) {
    return { error: isWrappedError(e) ? e.code : e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Dev scene scrubber (P08). Fixtures are computed here with a fixed clock (see
 * `resolveNow`) so golden frames are stable; `source=api` in the UI loads the same
 * fixture through `/api/wrapped` instead.
 */
export default async function ScenesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Read the request first so the route is dynamic and the env check runs per request.
  const sp = await searchParams;
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DEV_ROUTES !== 'true') notFound();
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const fixtures = await listFixtures();
  const requested = one('fixture') ?? DEFAULT_FIXTURE;
  const fixture =
    FIXTURE_NAME.test(requested) && fixtures.includes(requested) ? requested : DEFAULT_FIXTURE;
  const nowParam = one('now') ?? 'complete';
  const result = await loadStats(fixture, resolveNow(nowParam));

  return (
    <ScenesClient
      fixtures={fixtures}
      fixture={fixture}
      now={nowParam}
      stats={'stats' in result ? result.stats : null}
      error={'error' in result ? result.error : null}
      query={Object.fromEntries(Object.keys(sp).map((k) => [k, one(k)]))}
    />
  );
}
