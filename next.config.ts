import type { NextConfig } from 'next';

// Security headers, CSP and image config are added by later phases.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,
};

export default nextConfig;
