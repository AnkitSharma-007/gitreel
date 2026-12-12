/**
 * Web Share, clipboard and "open in browser" helpers for the export sheet and the
 * in-app-browser banner (plan §5.6).
 *
 * The share call must stay inside the user's gesture: iOS Safari drops the transient
 * activation at the first `await`. `shareNow` therefore calls `navigator.share`
 * synchronously and only handles the outcome afterwards.
 */

/** The part of `navigator` these helpers use (injectable in tests). */
export interface ShareNavigator {
  share?(data: ShareData): Promise<void>;
  canShare?(data: ShareData): boolean;
  clipboard?: { writeText(text: string): Promise<void> };
}

export type ShareOutcome =
  /** The share sheet completed. */
  | 'shared'
  /** The user dismissed the sheet (`AbortError`): ignore. */
  | 'aborted'
  /** Share isn't allowed here (`NotAllowedError`, no API, bad data): offer Download. */
  | 'blocked';

function currentNavigator(): ShareNavigator | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator as ShareNavigator);
}

/** `navigator.canShare({ files })`, false when the API is missing or throws. */
export function canShareFiles(
  files: readonly File[],
  nav: ShareNavigator | undefined = currentNavigator(),
): boolean {
  if (!files.length || !nav?.share || !nav.canShare) return false;
  try {
    return nav.canShare({ files: [...files] });
  } catch {
    return false;
  }
}

/** An `AbortError` this soon after the call can't be the user dismissing a share sheet. */
export const INSTANT_ABORT_MS = 400;

/**
 * Maps a `navigator.share` rejection to what the UI does next.
 *
 * `AbortError` is ambiguous: Chrome rejects a *failed* share with it too ("Share
 * failed", "Internal error: could not connect…"; only `PERMISSION_DENIED` becomes
 * `NotAllowedError`). So only an abort that reads as a cancel (Chrome "Share canceled",
 * Safari "…cancellation of share", "aborted") and came after a sheet could have been on
 * screen is treated as the user dismissing it; anything else offers Download.
 */
export function shareOutcomeOf(
  error: unknown,
  elapsedMs = Number.POSITIVE_INFINITY,
): Exclude<ShareOutcome, 'shared'> {
  const e = error as { name?: unknown; message?: unknown } | null;
  if (e?.name !== 'AbortError') return 'blocked';
  const message = typeof e.message === 'string' ? e.message : '';
  return /cancel|abort/i.test(message) && elapsedMs >= INSTANT_ABORT_MS ? 'aborted' : 'blocked';
}

function describeError(error: unknown): string {
  const e = error as { name?: unknown; message?: unknown } | null;
  return `${String(e?.name ?? 'Error')}: ${String(e?.message ?? '')}`;
}

/**
 * Share now, inside the current gesture: `navigator.share` runs before this function
 * returns, with nothing awaited first. `onOutcome` runs later (on the settled promise).
 */
export function shareNow(
  data: ShareData,
  onOutcome?: (outcome: ShareOutcome) => void,
  nav: ShareNavigator | undefined = currentNavigator(),
  now: () => number = () => performance.now(),
): void {
  if (!nav?.share) {
    onOutcome?.('blocked');
    return;
  }
  const started = now();
  const settle = (e: unknown) => {
    const outcome = shareOutcomeOf(e, now() - started);
    // The only trace of why a share failed on a phone (remote-debuggable console).
    if (outcome === 'blocked') console.warn(`[gitreel] share failed: ${describeError(e)}`);
    onOutcome?.(outcome);
  };
  let pending: Promise<void>;
  try {
    pending = nav.share(data);
  } catch (e) {
    settle(e);
    return;
  }
  pending.then(() => onOutcome?.('shared'), settle);
}

/** `clipboard.writeText`; resolves false when the clipboard is unavailable or refuses. */
export async function copyText(
  text: string,
  nav: ShareNavigator | undefined = currentNavigator(),
): Promise<boolean> {
  try {
    if (!nav?.clipboard) return false;
    await nav.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Android: open `href` in Chrome from an in-app WebView (plan §5.6). */
export function chromeIntentUrl(href: string): string {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;end`;
}

/** iOS (best effort): open `href` in Safari from an in-app WebView. */
export function safariUrl(href: string): string {
  const u = new URL(href);
  return `x-safari-https://${u.host}${u.pathname}${u.search}`;
}
