import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';

import { APP_NAME, getSiteUrl, TARGET_YEAR } from '@/config/app';
import { UI } from '@/core/copy';
import { THEME_COLOR } from '@/config/tokens';

import './globals.css';

// Static (non-variable) OFL instances so CSS, canvas and Satori render the same glyphs.
// TTF twins in public/fonts are for next/og (Satori cannot read woff2).
const bricolage = localFont({
  src: [
    { path: '../public/fonts/BricolageGrotesque-Bold.woff2', weight: '700', style: 'normal' },
    { path: '../public/fonts/BricolageGrotesque-ExtraBold.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--font-bricolage',
  display: 'swap',
  fallback: ['ui-sans-serif', 'system-ui', 'sans-serif'],
});

const geistSans = localFont({
  src: [
    { path: '../public/fonts/Geist-Regular.woff2', weight: '400', style: 'normal' },
    { path: '../public/fonts/Geist-Medium.woff2', weight: '500', style: 'normal' },
    { path: '../public/fonts/Geist-SemiBold.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-geist-sans',
  display: 'swap',
  fallback: ['ui-sans-serif', 'system-ui', 'sans-serif'],
});

const geistMono = localFont({
  src: [{ path: '../public/fonts/GeistMono-Medium.woff2', weight: '500', style: 'normal' }],
  variable: '--font-geist-mono',
  display: 'swap',
  fallback: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
});

// Landing metadata and the defaults every route inherits (P16). The share image is
// `app/opengraph-image.tsx` (also emitted as `twitter:image`).
const title = UI.meta.title(APP_NAME, TARGET_YEAR);
const description = UI.meta.description(TARGET_YEAR);

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title,
  description,
  applicationName: APP_NAME,
  openGraph: { type: 'website', siteName: APP_NAME, title, description },
  twitter: { card: 'summary_large_image', title, description },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: THEME_COLOR,
  colorScheme: 'dark',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className={`${bricolage.variable} ${geistSans.variable} ${geistMono.variable}`}>
      <body className="bg-ink-950 text-paper font-sans antialiased">{children}</body>
    </html>
  );
}
