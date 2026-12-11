'use client';
/**
 * In-app browser banner (plan §5.6): Instagram, Facebook, LinkedIn, X, TikTok, Snapchat
 * and LINE WebViews often can't save videos. Non-blocking and dismissible: the story
 * stays usable underneath, and export is still attempted if the user stays.
 *
 * Actions: Copy link; Android "Open in Chrome" (`intent://`); iOS best-effort
 * `x-safari-https://` plus the manual "⋯ → Open in browser" hint.
 */
import { useState } from 'react';
import { BANNER } from '@/components/export/strings';
import { useCapabilities } from '@/hooks/useCapabilities';
import { chromeIntentUrl, copyText, safariUrl } from '@/lib/share';
import { detectInAppBrowser, detectPlatform, type InAppBrowser, type Platform } from '@/lib/ua';

const DISMISS_KEY = 'gitreel:iab-banner:v1';

// ── Pure model (unit-tested) ────────────────────────────────────────────

export interface BannerState {
  app: InAppBrowser | null;
  platform: Platform;
  dismissed: boolean;
}

export function bannerState(ua: string, maxTouchPoints = 0, dismissed = false): BannerState {
  return { app: detectInAppBrowser(ua), platform: detectPlatform(ua, maxTouchPoints), dismissed };
}

export function bannerVisible(s: BannerState): boolean {
  return s.app !== null && !s.dismissed;
}

export function dismissBanner(s: BannerState): BannerState {
  return s.dismissed ? s : { ...s, dismissed: true };
}

// ── Component ───────────────────────────────────────────────────────────

function readDismissed(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    sessionStorage.setItem(DISMISS_KEY, '1');
  } catch {
    // Private mode / blocked storage: dismissal lasts for this page only.
  }
}

export function InAppBrowserBanner() {
  // `useCapabilities` has a server snapshot with no in-app browser, so SSR and
  // hydration render nothing and the banner appears right after.
  const { inAppBrowser, platform } = useCapabilities();
  const [dismissed, setDismissed] = useState(readDismissed);
  const [status, setStatus] = useState<string | null>(null);

  const state: BannerState = { app: inAppBrowser, platform, dismissed };
  if (!bannerVisible(state)) return null;

  const href = window.location.href;
  const onDismiss = () => {
    writeDismissed();
    setDismissed(dismissBanner(state).dismissed);
  };
  const onCopy = () => {
    void copyText(href).then((ok) => setStatus(ok ? BANNER.linkCopied : BANNER.copyFailed));
  };
  const action =
    'focus-visible:outline-cyan inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold focus-visible:outline-2';

  return (
    <aside
      aria-label={BANNER.label}
      className="fixed inset-x-0 top-0 z-40 px-3 pt-[max(0.5rem,env(safe-area-inset-top))]"
    >
      <div className="bg-paper text-ink-950 mx-auto flex max-w-[560px] flex-col gap-1 rounded-2xl py-2 pr-1 pl-4 shadow-xl">
        <div className="flex items-start gap-2">
          <p className="flex-1 pt-2.5 text-sm leading-snug font-semibold">{BANNER.message}</p>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={BANNER.dismiss}
            className="focus-visible:outline-ultraviolet hover:bg-ink-950/10 flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2"
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinecap="round"
            >
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className="-ml-3 flex flex-wrap items-center gap-1">
          <button type="button" onClick={onCopy} className={`${action} hover:bg-ink-950/10`}>
            {BANNER.copyLink}
          </button>
          {platform === 'android' ? (
            <a href={chromeIntentUrl(href)} className={`${action} hover:bg-ink-950/10`}>
              {BANNER.openInChrome}
            </a>
          ) : null}
          {platform === 'ios' ? (
            <>
              <a href={safariUrl(href)} className={`${action} hover:bg-ink-950/10`}>
                {BANNER.openInSafari}
              </a>
              <span className="text-ink-700 px-3 text-xs">{BANNER.iosHint}</span>
            </>
          ) : null}
        </div>
        <p role="status" aria-live="polite" className="text-ink-700 px-0 text-xs empty:hidden">
          {status}
        </p>
      </div>
    </aside>
  );
}
