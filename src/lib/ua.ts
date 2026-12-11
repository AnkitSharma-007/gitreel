/**
 * User-agent helpers (plan §5.6). Pure string functions: pass `navigator.userAgent`
 * (and `navigator.maxTouchPoints` for iPadOS) in. Used by the story chrome and by
 * P15's in-app-browser banner and button priority.
 */

export type Platform = 'ios' | 'android' | 'mac' | 'windows' | 'linux' | 'other';

export type InAppBrowser =
  | 'instagram'
  | 'facebook'
  | 'linkedin'
  | 'twitter'
  | 'tiktok'
  | 'snapchat'
  | 'line';

/** In-app browser signatures from plan §5.6, checked in this order. */
export const IN_APP_BROWSERS: readonly (readonly [InAppBrowser, RegExp])[] = Object.freeze([
  ['instagram', /Instagram/],
  ['facebook', /FBAN|FBAV|FB_IAB/],
  ['linkedin', /LinkedInApp/],
  ['twitter', /Twitter|TwitterAndroid/],
  ['tiktok', /BytedanceWebview|musical_ly/],
  ['snapchat', /Snapchat/],
  ['line', /\bLine\//],
]);

/**
 * The OS family. iPadOS 13+ reports a desktop Mac UA, so a "Macintosh" UA with touch
 * points counts as iOS.
 */
export function detectPlatform(ua: string, maxTouchPoints = 0): Platform {
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
  if (/Macintosh/.test(ua) && maxTouchPoints > 1) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
  if (/Windows/.test(ua)) return 'windows';
  if (/Linux|CrOS/.test(ua)) return 'linux';
  return 'other';
}

/** Which in-app browser `ua` belongs to, or `null` for a regular browser. */
export function detectInAppBrowser(ua: string): InAppBrowser | null {
  for (const [name, re] of IN_APP_BROWSERS) if (re.test(ua)) return name;
  return null;
}

export function isMobilePlatform(p: Platform): boolean {
  return p === 'ios' || p === 'android';
}
