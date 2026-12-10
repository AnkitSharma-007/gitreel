import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';

import { APP_NAME, getSiteUrl } from '@/config/app';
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

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: APP_NAME,
  description: 'Your year on GitHub, as a shareable video.',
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
