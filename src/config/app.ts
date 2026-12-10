/**
 * Central app configuration: the single source of truth for the edition year, the
 * product name, the site URL and cache defaults.
 *
 * `TARGET_YEAR` is the ONLY hardcoded year allowed in src/ and app/
 * (enforced by `pnpm check:years`). Everything year-related derives from it via
 * `src/config/year.ts`.
 *
 * This module must stay pure and worker-safe: no Node or DOM APIs. The only
 * environment read is in `getSiteUrl()`, and it can be given the env explicitly.
 */

/** The edition year. Bumping it is the whole yearly rollover (see docs/NEW_YEAR.md). */
export const TARGET_YEAR = 2026;

/** Working product name (open question Q1): rename here only. */
export const APP_NAME = 'GitReel';

const HOUR = 3_600;
const DAY = 24 * HOUR;

/** Cache TTL once the target year is complete: the data is final. */
export const FINAL_YEAR_TTL_SECONDS = 30 * DAY;

// ── Cache defaults (plan §8.1). Env vars with the same names override them at runtime. ──

/** Served as fresh while the year is in progress (`WRAPPED_FRESH_TTL_SECONDS`). */
export const WRAPPED_FRESH_TTL_SECONDS = 12 * HOUR;
/** Served stale-while-revalidate / during GitHub outages (`WRAPPED_HARD_TTL_SECONDS`). */
export const WRAPPED_HARD_TTL_SECONDS = 7 * DAY;
/** Not-found negative cache (`NEGATIVE_TTL_SECONDS`). */
export const NEGATIVE_TTL_SECONDS = HOUR;
/** Negative cache for organizations, which never become users. */
export const NEGATIVE_ORG_TTL_SECONDS = DAY;

// ── Other runtime defaults (plan §8.1) ──

/** Upstream GitHub request timeout (`GITHUB_TIMEOUT_MS`). */
export const GITHUB_TIMEOUT_MS = 8_000;
/** Uncached lookups per IP per minute (`RATE_LIMIT_UNCACHED_PER_MIN`). */
export const RATE_LIMIT_UNCACHED_PER_MIN = 20;

const LOCAL_SITE_URL = 'http://localhost:3000';

export interface SiteUrlEnv {
  NEXT_PUBLIC_SITE_URL?: string | undefined;
  NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL?: string | undefined;
}

/**
 * Canonical site origin, without a trailing slash. Resolution order:
 * 1. `NEXT_PUBLIC_SITE_URL` (custom domain, full URL);
 * 2. `https://${NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL}` (Vercel's *.vercel.app host);
 * 3. `http://localhost:3000`.
 *
 * The default argument uses literal `process.env.NEXT_PUBLIC_*` reads so Next.js
 * inlines them into client and worker bundles.
 */
export function getSiteUrl(
  env: SiteUrlEnv = {
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL:
      process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL,
  },
): string {
  const explicit = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return stripTrailingSlashes(explicit);

  const vercelHost = env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelHost) return `https://${stripTrailingSlashes(vercelHost.replace(/^https?:\/\//, ''))}`;

  return LOCAL_SITE_URL;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}
