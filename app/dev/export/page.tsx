import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { TARGET_YEAR } from '@/config/app';
import { computeWrappedStats } from '@/core/compute';
import { isWrappedError } from '@/core/errors';
import type { RawGraphQLEnvelope } from '@/core/raw';
import type { WrappedStats } from '@/core/types';

import ExportHarness from './_components/ExportHarness';

export const metadata: Metadata = {
  title: 'Export (dev)',
  robots: { index: false, follow: false },
};

const FIXTURE_DIR = path.join(process.cwd(), 'fixtures', 'github');
const FIXTURE_NAME = /^fixture-[a-z0-9-]+$/;
const DEFAULT_FIXTURE = 'fixture-polyglot';

async function listFixtures(): Promise<string[]> {
  const files = await readdir(FIXTURE_DIR);
  return files
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .filter((n) => FIXTURE_NAME.test(n))
    .sort();
}

/** Fixed clock (the year is over), so exports are identical day to day. */
async function loadStats(name: string): Promise<{ stats: WrappedStats } | { error: string }> {
  try {
    const env = JSON.parse(
      await readFile(path.join(FIXTURE_DIR, `${name}.json`), 'utf8'),
    ) as RawGraphQLEnvelope;
    if (!env.data) throw new Error('fixture has no data');
    const now = new Date(Date.UTC(TARGET_YEAR + 1, 0, 1, 12));
    return { stats: computeWrappedStats(env.data, { year: TARGET_YEAR, now }) };
  } catch (e) {
    return { error: isWrappedError(e) ? e.code : e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Export harness (P12): capability report, rung / tier / worker overrides, run and
 * cancel, timings, an in-browser `verify-mp4` summary, preview and download. Driven by
 * `tests/export/**` through `window.__gitreelExport`. 404 in production unless
 * `ENABLE_DEV_ROUTES=true`.
 */
export default async function ExportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DEV_ROUTES !== 'true') notFound();
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const fixtures = await listFixtures();
  const requested = one('fixture') ?? DEFAULT_FIXTURE;
  const fixture =
    FIXTURE_NAME.test(requested) && fixtures.includes(requested) ? requested : DEFAULT_FIXTURE;
  const result = await loadStats(fixture);

  return (
    <ExportHarness
      fixtures={fixtures}
      fixture={fixture}
      stats={'stats' in result ? result.stats : null}
      error={'error' in result ? result.error : null}
      query={Object.fromEntries(Object.keys(sp).map((k) => [k, one(k) ?? '']))}
    />
  );
}
