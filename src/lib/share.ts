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

/** Maps a `navigator.share` rejection to what the UI does next. */
export function shareOutcomeOf(error: unknown): Exclude<ShareOutcome, 'shared'> {
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'AbortError' ? 'aborted' : 'blocked';
}

/**
 * Share now, inside the current gesture: `navigator.share` runs before this function
 * returns, with nothing awaited first. `onOutcome` runs later (on the settled promise).
 */
export function shareNow(
  data: ShareData,
  onOutcome?: (outcome: ShareOutcome) => void,
  nav: ShareNavigator | undefined = currentNavigator(),
): void {
  if (!nav?.share) {
    onOutcome?.('blocked');
    return;
  }
  let pending: Promise<void>;
  try {
    pending = nav.share(data);
  } catch (e) {
    onOutcome?.(shareOutcomeOf(e));
    return;
  }
  pending.then(
    () => onOutcome?.('shared'),
    (e: unknown) => onOutcome?.(shareOutcomeOf(e)),
  );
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
