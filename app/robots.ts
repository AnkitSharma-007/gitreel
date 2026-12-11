import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/config/app';

/** Profiles are crawlable (their share cards too); the API and dev tools are not. */
export default function robots(): MetadataRoute.Robots {
  const site = getSiteUrl();
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/dev/'] },
    sitemap: `${site}/sitemap.xml`,
    host: site,
  };
}
