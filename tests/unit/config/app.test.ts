import { describe, expect, it } from 'vitest';

import {
  APP_NAME,
  GITHUB_TIMEOUT_MS,
  NEGATIVE_ORG_TTL_SECONDS,
  NEGATIVE_TTL_SECONDS,
  RATE_LIMIT_UNCACHED_PER_MIN,
  TARGET_YEAR,
  WRAPPED_FRESH_TTL_SECONDS,
  WRAPPED_HARD_TTL_SECONDS,
  getSiteUrl,
} from '@/config/app';
import { FEATURED_PROFILES } from '@/config/featured';

describe('app config', () => {
  it('exposes the edition and name', () => {
    expect(Number.isInteger(TARGET_YEAR)).toBe(true);
    expect(APP_NAME).toBe('GitReel');
  });

  it('matches the §8.1 defaults', () => {
    expect(WRAPPED_FRESH_TTL_SECONDS).toBe(43_200);
    expect(WRAPPED_HARD_TTL_SECONDS).toBe(604_800);
    expect(NEGATIVE_TTL_SECONDS).toBe(3_600);
    expect(NEGATIVE_ORG_TTL_SECONDS).toBe(86_400);
    expect(GITHUB_TIMEOUT_MS).toBe(8_000);
    expect(RATE_LIMIT_UNCACHED_PER_MIN).toBe(20);
  });
});

describe('getSiteUrl', () => {
  it('prefers NEXT_PUBLIC_SITE_URL', () => {
    expect(
      getSiteUrl({
        NEXT_PUBLIC_SITE_URL: 'https://gitreel.example/',
        NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL: 'gitreel.vercel.app',
      }),
    ).toBe('https://gitreel.example');
  });

  it('falls back to the Vercel production host over https', () => {
    expect(
      getSiteUrl({
        NEXT_PUBLIC_SITE_URL: '  ',
        NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL: 'gitreel.vercel.app',
      }),
    ).toBe('https://gitreel.vercel.app');
    expect(
      getSiteUrl({ NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL: 'https://gitreel.vercel.app/' }),
    ).toBe('https://gitreel.vercel.app');
  });

  it('falls back to localhost', () => {
    expect(getSiteUrl({})).toBe('http://localhost:3000');
    expect(
      getSiteUrl({ NEXT_PUBLIC_SITE_URL: '', NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL: '' }),
    ).toBe('http://localhost:3000');
  });
});

describe('featured profiles', () => {
  it('has 4 placeholder entries with valid-looking logins', () => {
    expect(FEATURED_PROFILES).toHaveLength(4);
    for (const p of FEATURED_PROFILES) {
      expect(p.login).toMatch(/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i);
      expect(p.blurb.length).toBeGreaterThan(0);
    }
  });
});
