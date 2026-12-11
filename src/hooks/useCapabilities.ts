'use client';
/**
 * Device/browser capabilities the story UI adapts to: reduced motion, the §5.8
 * breakpoint class, the OS family and in-app browsers. Values come from `matchMedia`
 * and `navigator` through `useSyncExternalStore`, so the server snapshot (phone, full
 * motion, unknown platform) never causes a hydration mismatch.
 *
 * The video tier (A–D) is separate: see `detectTier` in `src/render/tier.ts`.
 */
import { useSyncExternalStore } from 'react';
import { detectInAppBrowser, detectPlatform, type InAppBrowser, type Platform } from '@/lib/ua';

/** §5.8 breakpoints: < 640 phone, 640–1023 tablet, ≥ 1024 desktop. */
export type ViewportClass = 'phone' | 'tablet' | 'desktop';

export interface Capabilities {
  reducedMotion: boolean;
  viewport: ViewportClass;
  /** Primary input is a finger (`pointer: coarse`). */
  coarsePointer: boolean;
  platform: Platform;
  inAppBrowser: InAppBrowser | null;
  /** `devicePixelRatio`, capped at 2 for the story canvas. */
  dpr: number;
}

export const SERVER_CAPABILITIES: Capabilities = Object.freeze({
  reducedMotion: false,
  viewport: 'phone',
  coarsePointer: true,
  platform: 'other',
  inAppBrowser: null,
  dpr: 1,
});

export const MAX_STORY_DPR = 2;

const QUERIES = {
  reducedMotion: '(prefers-reduced-motion: reduce)',
  tablet: '(min-width: 640px)',
  desktop: '(min-width: 1024px)',
  coarse: '(pointer: coarse)',
} as const;

export function viewportClassOf(tablet: boolean, desktop: boolean): ViewportClass {
  if (desktop) return 'desktop';
  return tablet ? 'tablet' : 'phone';
}

function matches(q: string): boolean {
  try {
    return window.matchMedia(q).matches;
  } catch {
    return false;
  }
}

let cached: Capabilities | null = null;

function read(): Capabilities {
  const ua = navigator.userAgent;
  const next: Capabilities = {
    reducedMotion: matches(QUERIES.reducedMotion),
    viewport: viewportClassOf(matches(QUERIES.tablet), matches(QUERIES.desktop)),
    coarsePointer: matches(QUERIES.coarse),
    platform: detectPlatform(ua, navigator.maxTouchPoints ?? 0),
    inAppBrowser: detectInAppBrowser(ua),
    dpr: Math.min(MAX_STORY_DPR, window.devicePixelRatio || 1),
  };
  // Keep the snapshot referentially stable while nothing changed.
  if (
    cached &&
    (Object.keys(next) as (keyof Capabilities)[]).every((k) => cached![k] === next[k])
  ) {
    return cached;
  }
  cached = next;
  return next;
}

function subscribe(onChange: () => void): () => void {
  const lists = Object.values(QUERIES).map((q) => window.matchMedia(q));
  for (const l of lists) l.addEventListener('change', onChange);
  window.addEventListener('resize', onChange);
  return () => {
    for (const l of lists) l.removeEventListener('change', onChange);
    window.removeEventListener('resize', onChange);
  };
}

export function useCapabilities(): Capabilities {
  return useSyncExternalStore(subscribe, read, () => SERVER_CAPABILITIES);
}
