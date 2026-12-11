import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/config/app';

/** Landing only: profile pages are discovered through shared links, not listed. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${getSiteUrl()}/`, changeFrequency: 'daily', priority: 1 }];
}
