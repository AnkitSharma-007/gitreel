/**
 * Featured cards for the landing page: `src/config/featured.ts` plus, when the profile
 * is already cached, its archetype and canonical login. Reads the cache only and never
 * triggers a GitHub fetch (the daily cron keeps these warm).
 */
import 'server-only';
import { TARGET_YEAR } from '@/config/app';
import { FEATURED_PROFILES, type FeaturedProfile } from '@/config/featured';
import { archetypeName } from '@/core/copy';
import { getCacheStore, wrappedCacheKey } from '@/server/cache/index';
import type { CacheStore } from '@/server/contracts';
import { parseCacheEntry } from '@/server/wrapped-service';
import type { FeaturedCardData } from './FeaturedCard';

/** A slow cache must not hold the landing page up. */
export const FEATURED_READ_TIMEOUT_MS = 600;

async function peek(store: CacheStore, login: string, year: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      store.get(wrappedCacheKey(year, login)),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), FEATURED_READ_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function featuredCards(
  profiles: readonly FeaturedProfile[] = FEATURED_PROFILES,
  store: CacheStore = getCacheStore(),
  year = TARGET_YEAR,
): Promise<FeaturedCardData[]> {
  return Promise.all(
    profiles.map(async (p) => {
      const entry = parseCacheEntry(await peek(store, p.login, year), year);
      if (entry?.kind === 'stats') {
        return {
          login: entry.stats.profile.login,
          blurb: p.blurb,
          archetype: archetypeName(entry.stats.archetype.id),
        };
      }
      return { login: p.login, blurb: p.blurb, archetype: null };
    }),
  );
}
