/**
 * Env-driven kill switches for the Hobby-only operating mode (plan §10.5). They shed
 * load without code changes: set the variable, redeploy.
 *
 * - `DISABLE_OG=true`: profile pages point `og:image` / `twitter:image` at the static
 *   landing card, and `/{login}/opengraph-image` redirects there instead of rendering.
 * - `FEATURED_ONLY=true`: only featured and already-cached profiles are served. Any
 *   other lookup gets the friendly "busy" state (page) or a 429 (API), without touching
 *   GitHub. Background refreshes of stale non-featured entries are skipped too.
 *
 * `NEXT_PUBLIC_ASSET_CDN=jsdelivr` is the third lever, but it is a public build-time
 * variable read where it is used (`src/render/lottie/layer.ts`, `next.config.ts` CSP),
 * since this module is server-only.
 */
import 'server-only';
import { FEATURED_PROFILES } from '@/config/featured';

export interface KillSwitches {
  disableOg: boolean;
  featuredOnly: boolean;
}

export interface KillSwitchEnv {
  DISABLE_OG?: string | undefined;
  FEATURED_ONLY?: string | undefined;
}

/** `true`, `1`, `yes`, `on` (any case) enable a switch; anything else leaves it off. */
export function envFlag(raw: string | undefined): boolean {
  return /^(?:1|true|yes|on)$/i.test(raw?.trim() ?? '');
}

/** Read per call: cheap, and tests can stub the env. */
export function killSwitchesFromEnv(env: KillSwitchEnv = process.env as KillSwitchEnv): KillSwitches {
  return { disableOg: envFlag(env.DISABLE_OG), featuredOnly: envFlag(env.FEATURED_ONLY) };
}

const FEATURED = new Set(FEATURED_PROFILES.map((p) => p.login.toLowerCase()));

export function isFeaturedLogin(login: string): boolean {
  return FEATURED.has(login.toLowerCase());
}

/** `Retry-After` for a lookup refused under `FEATURED_ONLY` (seconds). */
export const BUSY_RETRY_AFTER = 300;
