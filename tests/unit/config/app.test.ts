import { describe, expect, it } from 'vitest';

import { getSiteUrl } from '@/config/app';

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
