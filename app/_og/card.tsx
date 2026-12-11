/**
 * Shared Open Graph card rendering (plan Phase 6, §5.2–5.3) for the profile card
 * (`app/[username]/opengraph-image.tsx`) and the branded generic card (landing OG and
 * every error state). Always Clean tone. Rendered by `next/og` (Satori + Resvg) on the
 * Node runtime with the static TTF twins in `public/fonts`.
 *
 * `_og` is a private folder: it never becomes a route.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { APP_NAME, getSiteUrl } from '@/config/app';
import { COLORS, TONE_ACCENTS } from '@/config/tokens';
import { archetypeName, copyYearLabel, count, formatNumber, siteHostFromUrl, UI } from '@/core/copy';
import type { WrappedStats } from '@/core/types';
import { OG_CACHE_CONTROL, OG_SIZE } from './constants';

// Read once per instance. `process.cwd()` + literal paths are traced into the function.
const fontFiles = await Promise.all([
  readFile(join(process.cwd(), 'public/fonts/BricolageGrotesque-ExtraBold.ttf')),
  readFile(join(process.cwd(), 'public/fonts/Geist-Medium.ttf')),
  readFile(join(process.cwd(), 'public/fonts/Geist-SemiBold.ttf')),
  readFile(join(process.cwd(), 'public/fonts/GeistMono-Medium.ttf')),
]);

const FONTS = [
  { name: 'Bricolage', data: fontFiles[0], weight: 800 as const, style: 'normal' as const },
  { name: 'Geist', data: fontFiles[1], weight: 500 as const, style: 'normal' as const },
  { name: 'Geist', data: fontFiles[2], weight: 600 as const, style: 'normal' as const },
  { name: 'GeistMono', data: fontFiles[3], weight: 500 as const, style: 'normal' as const },
];

const ACCENT = TONE_ACCENTS.clean;
const BACKGROUND = [
  `radial-gradient(circle at 92% 8%, ${ACCENT.primary}99 0%, transparent 46%)`,
  `radial-gradient(circle at 4% 100%, ${ACCENT.secondary}66 0%, transparent 42%)`,
  COLORS['ink-950'],
].join(', ');

/**
 * Display names are shown only when every character is covered by the bundled Latin
 * fonts (plan §5.3: other scripts fall back to `@login`). This also keeps Satori from
 * fetching emoji or fallback glyphs over the network.
 */
const LATIN_ONLY = /^[\p{Script=Latin}\p{Script=Common}\p{M}]+$/u;
const NO_EMOJI = /^[^\p{Extended_Pictographic}]+$/u;

export function displayName(name: string | null, max = 34): string | null {
  const trimmed = name?.trim();
  if (!trimmed || !LATIN_ONLY.test(trimmed) || !NO_EMOJI.test(trimmed)) return null;
  const chars = [...trimmed];
  return chars.length <= max ? trimmed : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** Font size that fits `text` in `width` (~0.6 em per glyph: Bricolage ExtraBold, Geist Mono). */
export function fitFontSize(text: string, width: number, max: number, min = 24): number {
  const estimate = width / Math.max(1, [...text].length * 0.6);
  return Math.round(Math.max(min, Math.min(max, estimate)));
}

function siteHost(): string {
  return siteHostFromUrl(getSiteUrl());
}

function Brand() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <div
        style={{
          width: 22,
          height: 22,
          borderRadius: 6,
          background: `linear-gradient(135deg, ${ACCENT.primary}, ${ACCENT.secondary})`,
        }}
      />
      <div style={{ fontFamily: 'Bricolage', fontSize: 30, color: COLORS.paper }}>{APP_NAME}</div>
    </div>
  );
}

function Stat({ label, value, chip }: { label: string; value: string; chip?: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div
        style={{
          fontFamily: 'GeistMono',
          fontSize: 18,
          letterSpacing: 1,
          textTransform: 'uppercase',
          color: COLORS['paper-64'],
        }}
      >
        {label}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {chip ? (
          <div style={{ width: 22, height: 22, borderRadius: 11, background: chip }} />
        ) : null}
        <div style={{ fontFamily: 'Geist', fontWeight: 600, fontSize: 32, color: COLORS.paper }}>
          {value}
        </div>
      </div>
    </div>
  );
}

function Avatar({ src, login }: { src: string | null; login: string }) {
  const ring = {
    display: 'flex',
    width: 132,
    height: 132,
    borderRadius: 66,
    padding: 5,
    background: `linear-gradient(135deg, ${ACCENT.primary}, ${ACCENT.secondary})`,
  };
  return (
    <div style={ring}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- Satori, not the DOM
        <img src={src} width={122} height={122} style={{ borderRadius: 61 }} alt="" />
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 122,
            height: 122,
            borderRadius: 61,
            background: COLORS['ink-900'],
            fontFamily: 'Bricolage',
            fontSize: 60,
            color: COLORS.paper,
          }}
        >
          {login.slice(0, 1).toUpperCase()}
        </div>
      )}
    </div>
  );
}

/** The profile card: avatar, handle, total, longest streak, top language, archetype. */
export function ProfileCard({ stats, avatar }: { stats: WrappedStats; avatar: string | null }) {
  const login = stats.profile.login;
  const name = displayName(stats.profile.name);
  const top = stats.languages.top[0];
  const handle = `@${login}`;
  const link = `${siteHost()}/${login}`;
  return (
    <div
      style={{
        display: 'flex',
        width: '100%',
        height: '100%',
        padding: 64,
        background: BACKGROUND,
        color: COLORS.paper,
        fontFamily: 'Geist',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', width: 520, height: '100%' }}>
        <Brand />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginTop: 64 }}>
          <Avatar src={avatar} login={login} />
          <div
            style={{
              fontFamily: 'Bricolage',
              fontSize: fitFontSize(handle, 500, 60),
              lineHeight: 1.05,
            }}
          >
            {handle}
          </div>
          {name ? (
            <div style={{ fontSize: 28, fontWeight: 500, color: COLORS['paper-64'] }}>{name}</div>
          ) : null}
        </div>
        <div
          style={{
            display: 'flex',
            marginTop: 'auto',
            fontFamily: 'GeistMono',
            fontSize: fitFontSize(link, 500, 24, 14),
            color: COLORS.volt,
          }}
        >
          {link}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          flex: 1,
          paddingLeft: 40,
          borderLeft: `2px solid ${COLORS['ink-700']}`,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignSelf: 'flex-start',
            padding: '8px 16px',
            borderRadius: 999,
            border: `2px solid ${COLORS['ink-700']}`,
            fontFamily: 'GeistMono',
            fontSize: 20,
            color: COLORS.paper,
          }}
        >
          {copyYearLabel(stats, stats.year)}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              fontFamily: 'Bricolage',
              fontSize: fitFontSize(formatNumber(stats.totals.contributions), 500, 112),
              lineHeight: 1,
              color: COLORS.paper,
            }}
          >
            {formatNumber(stats.totals.contributions)}
          </div>
          <div style={{ marginTop: 4, fontSize: 26, fontWeight: 500, color: COLORS['paper-64'] }}>
            contributions
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Stat label="Longest streak" value={count(stats.streaks.longest.length, 'day')} />
          <Stat
            label="Top language"
            value={top ? top.name : 'Language-agnostic'}
            chip={top?.color}
          />
          <Stat label="Archetype" value={archetypeName(stats.archetype.id)} />
        </div>
      </div>
    </div>
  );
}

/** The branded generic card: landing OG and every non-story state. */
export function GenericCard({ year }: { year: number }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        width: '100%',
        height: '100%',
        padding: 72,
        background: BACKGROUND,
        color: COLORS.paper,
        fontFamily: 'Geist',
      }}
    >
      <Brand />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
        <div style={{ fontFamily: 'Bricolage', fontSize: 104, lineHeight: 1 }}>
          {UI.landing.headline(year)}
        </div>
        <div style={{ fontSize: 34, fontWeight: 500, color: COLORS['paper-64'], maxWidth: 900 }}>
          Your public GitHub year as a short, shareable video.
        </div>
      </div>
      <div style={{ display: 'flex', fontFamily: 'GeistMono', fontSize: 26, color: COLORS.volt }}>
        {siteHost()}
      </div>
    </div>
  );
}

export function renderCard(
  element: React.ReactElement,
  cacheControl: string = OG_CACHE_CONTROL,
): ImageResponse {
  return new ImageResponse(element, {
    ...OG_SIZE,
    fonts: FONTS,
    headers: { 'Cache-Control': cacheControl },
  });
}
