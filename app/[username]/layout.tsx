/**
 * `/[username]` metadata (plan Phase 6): title and description from `UI.meta`, Open
 * Graph + `summary_large_image`, the canonical URL from `getSiteUrl()`, and `noindex`
 * for every state that is not a story.
 *
 * The share image is the colocated `opengraph-image.tsx` (Next.js also emits it as
 * `twitter:image`). Under `DISABLE_OG` both point at the static landing card instead.
 */
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { cache } from 'react';
import { OG_SIZE, STATIC_OG_PATH } from '../_og/constants';
import { APP_NAME, getSiteUrl } from '@/config/app';
import { UI } from '@/core/copy';
import { isValidLogin } from '@/core/username';
import { killSwitchesFromEnv } from '@/server/kill-switches';
import { getWrappedService } from '@/server/wrapped-service';

/** One lookup per render for the metadata (the page makes its own, deduped in the service). */
const lookup = cache((login: string) => getWrappedService().get(login));

function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export async function generateMetadata({ params }: LayoutProps<'/[username]'>): Promise<Metadata> {
  const username = decodeSegment((await params).username);
  const year = getWrappedService().year;
  const site = getSiteUrl();

  const result = isValidLogin(username) ? await lookup(username) : null;
  if (!result?.ok) {
    return {
      title: UI.meta.errorTitle(APP_NAME),
      description: UI.meta.description(year),
      robots: { index: false, follow: true },
    };
  }

  const login = result.login;
  const url = `${site}/${encodeURIComponent(login)}`;
  const title = UI.meta.userTitle(login, year, APP_NAME);
  const description = UI.meta.userDescription(login, year);
  const images = killSwitchesFromEnv().disableOg
    ? [{ url: STATIC_OG_PATH, ...OG_SIZE, alt: APP_NAME }]
    : undefined;

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: 'profile',
      siteName: APP_NAME,
      title,
      description,
      url,
      username: login,
      ...(images ? { images } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      ...(images ? { images } : {}),
    },
  };
}

export default function UserLayout({ children }: { children: ReactNode }) {
  return children;
}
