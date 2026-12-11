/** OG constants shared by the image routes and `generateMetadata` (no rendering code). */

export const OG_SIZE = { width: 1200, height: 630 } as const;

/** The landing card (`app/opengraph-image.tsx`), served instead when `DISABLE_OG` is on. */
export const STATIC_OG_PATH = '/opengraph-image';

/** CDN caching for a rendered card (plan §1.3). */
export const OG_CACHE_CONTROL = 'public, s-maxage=43200, stale-while-revalidate=86400';
/** Generic card for a transient failure or the busy state: retried soon. */
export const OG_SHORT_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';
/** The `DISABLE_OG` redirect. */
export const OG_REDIRECT_CACHE_CONTROL = 'public, s-maxage=3600';
