/**
 * `GET /api/wrapped/[username]`: the public JSON API (plan §1.3).
 *
 * - 200 `{ ok: true, stats }` with `Cache-Control: public, s-maxage=3600,
 *   stale-while-revalidate=86400`;
 * - errors `{ ok: false, error: { code, retryAfter? } }` with the code's HTTP status,
 *   `Cache-Control: no-store`, and `Retry-After` on 429.
 *
 * `x-gitreel-cache` reports where the answer came from (fresh/stale/negative/miss/bypass).
 */
import type { NextRequest } from 'next/server';
import { clientIpFrom } from '@/server/ratelimit';
import { getWrappedService } from '@/server/wrapped-service';

export const runtime = 'nodejs';
/** Worst case: ~12 s fetch budget plus cache round trips (plan §1.5 note). */
export const maxDuration = 15;

const SUCCESS_CACHE_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=86400';

export async function GET(request: NextRequest, ctx: RouteContext<'/api/wrapped/[username]'>) {
  const { username } = await ctx.params;
  const result = await getWrappedService().get(username, {
    clientIp: clientIpFrom(request.headers),
  });

  if (result.ok) {
    return Response.json(
      { ok: true, stats: result.stats },
      {
        headers: {
          'Cache-Control': SUCCESS_CACHE_CONTROL,
          'x-gitreel-cache': result.cache,
        },
      },
    );
  }

  const payload = result.error.toPayload();
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    'x-gitreel-cache': result.cache,
  };
  if (payload.retryAfter !== undefined) headers['Retry-After'] = String(payload.retryAfter);
  return Response.json({ ok: false, error: payload }, { status: result.error.httpStatus, headers });
}
