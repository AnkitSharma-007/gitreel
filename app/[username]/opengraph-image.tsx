/**
 * `GET /{login}/opengraph-image`: the 1200×630 share card (plan §1.3, Phase 6).
 *
 * - Always Clean tone, whatever `?tone=` the shared link carries.
 * - Story profiles get the profile card. Low activity, not found, organizations and
 *   invalid logins get the branded generic card (cached like a profile card); transient
 *   failures and the `FEATURED_ONLY` busy state get it with a short cache.
 * - `DISABLE_OG=true` (kill switch): redirects to the static landing card, no render.
 *
 * There is no `twitter-image` twin: with none, Next.js emits `twitter:image` from the
 * Open Graph image, so X and the other crawlers share one CDN-cached render.
 */
import { NextRequest } from 'next/server';
import { GET as avatarGET } from '../api/avatar/[username]/route';
import { GenericCard, ProfileCard, renderCard } from '../_og/card';
import {
  OG_REDIRECT_CACHE_CONTROL,
  OG_SHORT_CACHE_CONTROL,
  STATIC_OG_PATH,
} from '../_og/constants';
import { APP_NAME, getSiteUrl } from '@/config/app';
import { isTransientErrorCode } from '@/core/errors';
import { killSwitchesFromEnv } from '@/server/kill-switches';
import { serverLog } from '@/server/log';
import { getWrappedService } from '@/server/wrapped-service';

export const alt = `${APP_NAME} card: GitHub year in review`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

const AVATAR_SIZE = 244;
const AVATAR_BUDGET_MS = 2_500;
/** Formats Satori decodes. */
const AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif']);

function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * The avatar as a data URI, through the same handler as `/api/avatar` (identicons in
 * fixtures mode, the guarded GitHub fetch in live mode). `null` → initial-letter disc.
 */
async function avatarDataUri(login: string): Promise<string | null> {
  const url = new URL(`/api/avatar/${encodeURIComponent(login)}?s=${AVATAR_SIZE}`, getSiteUrl());
  const fetchAvatar = async (): Promise<string | null> => {
    const res = await avatarGET(new NextRequest(url), {
      params: Promise.resolve({ username: login }),
    });
    const type = res.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!res.ok || !AVATAR_TYPES.has(type)) {
      await res.body?.cancel();
      return null;
    }
    return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), AVATAR_BUDGET_MS);
  });
  try {
    return await Promise.race([fetchAvatar(), timeout]);
  } catch (e) {
    serverLog('warn', 'og_avatar_failed', { login, error: e });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export default async function Image({ params }: { params: Promise<{ username: string }> }) {
  if (killSwitchesFromEnv().disableOg) {
    return new Response(null, {
      status: 307,
      headers: { Location: STATIC_OG_PATH, 'Cache-Control': OG_REDIRECT_CACHE_CONTROL },
    });
  }

  const username = decodeSegment((await params).username);
  const result = await getWrappedService().get(username);
  const year = getWrappedService().year;

  if (!result.ok) {
    const transient = result.busy === true || isTransientErrorCode(result.error.code);
    return renderCard(<GenericCard year={year} />, transient ? OG_SHORT_CACHE_CONTROL : undefined);
  }
  if (result.stats.flags.lowActivity) return renderCard(<GenericCard year={year} />);

  const avatar = await avatarDataUri(result.login);
  return renderCard(<ProfileCard stats={result.stats} avatar={avatar} />);
}
