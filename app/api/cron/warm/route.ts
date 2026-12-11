/**
 * `GET /api/cron/warm`: Vercel Cron (daily, see `vercel.json`) re-fetches the featured
 * profiles so the landing page's cards are always cache hits.
 *
 * Guarded by `Authorization: Bearer ${CRON_SECRET}` (Vercel Cron sends it). Without a
 * configured `CRON_SECRET` the route refuses every request.
 */
import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { FEATURED_PROFILES } from '@/config/featured';
import { serverLog } from '@/server/log';
import { getWrappedService } from '@/server/wrapped-service';

export const runtime = 'nodejs';
/** Profiles refresh in parallel; each lookup has a ~12 s budget. */
export const maxDuration = 30;

type WarmStatus = 'ok' | 'error' | 'skipped';

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    serverLog('error', 'cron_secret_missing');
    return Response.json(
      { ok: false, error: 'CRON_SECRET is not configured' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!bearerMatches(request.headers.get('authorization'), secret)) {
    return Response.json(
      { ok: false, error: 'unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const service = getWrappedService();
  const now = new Date();
  const results = await Promise.all(
    FEATURED_PROFILES.map(async ({ login }) => {
      const r = await service.refresh(login, { now });
      const status: WarmStatus = r === null ? 'skipped' : r.ok ? 'ok' : 'error';
      return r && !r.ok ? { login, status, code: r.error.code } : { login, status };
    }),
  );

  const summary = {
    ok: results.filter((r) => r.status === 'ok').length,
    error: results.filter((r) => r.status === 'error').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
  };
  serverLog(summary.error > 0 ? 'warn' : 'info', 'cron_warm', summary);
  return Response.json(
    { ok: true, results, summary },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

function bearerMatches(header: string | null, secret: string): boolean {
  if (!header) return false;
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
