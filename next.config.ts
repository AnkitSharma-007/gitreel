import type { NextConfig } from 'next';

// Security headers, CSP and image config are added by later phases.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,

  /**
   * Security headers on every response (P16, plan Phase 6). Pages are ISR/static, so no
   * per-request nonce is possible:
   * - `script-src 'unsafe-inline'` is what Next.js needs for its inline RSC payload
   *   scripts (`self.__next_f.push`) without nonces; `'wasm-unsafe-eval'` is for the
   *   dotLottie WASM; `'unsafe-eval'` is added in development only (React dev tooling).
   * - `style-src 'unsafe-inline'`: React `style` attributes and Next's inline styles.
   * - `NEXT_PUBLIC_ASSET_CDN=jsdelivr` (kill switch) allows fetching the version-pinned
   *   dotLottie WASM from jsDelivr.
   */
  async headers() {
    const isDev = process.env.NODE_ENV === 'development';
    const assetCdn =
      process.env.NEXT_PUBLIC_ASSET_CDN?.trim() === 'jsdelivr' ? ' https://cdn.jsdelivr.net' : '';
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      "worker-src 'self' blob:",
      "media-src 'self' blob:",
      "img-src 'self' data: blob:",
      `connect-src 'self'${assetCdn}`,
      "font-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ');
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()',
          },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ];
  },
};

export default nextConfig;
