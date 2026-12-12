/**
 * Landing, state-page, banner, export-sheet and metadata strings (plan §5.6, §5.7,
 * Phase 4). Year-dependent strings are functions of `year`: never write a literal year.
 *
 * Consumers: P11 (landing, state pages), P14 (quiet scene steps), P15 (export sheet,
 * in-app banner), P16 (metadata).
 */

/** The private-contributions steps (Phase 4), shared by the state page and the quiet scene. */
export const PRIVATE_CONTRIBUTIONS = {
  steps: [
    'Open your GitHub profile',
    'Click “Contribution settings” above the contribution graph',
    'Enable “Private contributions”',
  ],
  alt: 'Or: Settings → Public profile → Contributions & activity → “Include private contributions on my profile”',
  refresh: 'Then refresh in a few minutes.',
} as const;

/** Seconds → `"1:05"` (or `"0:09"`). Negative / NaN read `"0:00"`. Hours roll into minutes. */
export function formatCountdown(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const UI = {
  landing: {
    /** "Your {year}, in code." */
    headline: (year: number) => `Your ${year}, in code.`,
    /** Appended to the headline while the year is in progress. */
    soFarSuffix: 'so far',
    subhead: 'Your public GitHub year as a short, shareable video. No sign-in, no tracking.',
    inputLabel: 'GitHub username',
    inputPrefix: 'github.com/',
    inputPlaceholder: 'octocat',
    invalidHint: 'Usernames use letters, numbers and single hyphens (up to 39 characters).',
    submit: 'Generate',
    featuredTitle: 'Or try one of these',
    /** Shown instead of the lookup when `TARGET_YEAR` is in the future. */
    upcoming: (year: number) => `Your ${year} Wrapped opens Jan 1`,
    upcomingBody: 'Come back on New Year’s Day for your full year in code.',
    footer: {
      notAffiliated: 'Not affiliated with GitHub',
      openSource: 'Open source (MIT)',
      privacy: 'Privacy: no accounts, no tracking cookies',
      madeBy: 'Made by',
      author: 'Ankit Sharma',
      authorUrl: 'https://github.com/AnkitSharma-007',
      source: 'Source on GitHub',
      sourceUrl: 'https://github.com/AnkitSharma-007/gitreel',
    },
  },

  /** Year status labels (plan §3.5). */
  year: {
    /** "{year} so far · through {Mon D}" */
    soFar: (year: number, through: string) => `${year} so far · through ${through}`,
    complete: (year: number) => String(year),
    /** "{year} opens on Jan 1" */
    opensOn: (year: number) => `${year} opens on Jan 1`,
  },

  states: {
    loading: 'Unwrapping your year…',
    invalidUsername: {
      title: 'That doesn’t look like a GitHub username',
      body: 'Usernames use letters, numbers and single hyphens, up to 39 characters.',
      action: 'Try again',
    },
    notFound: {
      title: (login: string) => `We couldn’t find @${login}`,
      body: 'Check the spelling, or try another GitHub username.',
      /** Only for case differences (Phase 4). */
      didYouMean: (suggestion: string) => `Did you mean @${suggestion}?`,
      action: 'Try another username',
    },
    organization: {
      title: (org: string) => `@${org} is an organization`,
      body: 'Wrapped is for people. Try a member’s handle.',
      /** The full Phase 4 sentence. */
      message: (org: string) =>
        `@${org} is an organization. Wrapped is for people. Try a member’s handle.`,
      action: 'Try another username',
    },
    lowActivity: {
      title: 'Quiet year?',
      body: 'If most of your work happens in private repos, GitHub hides it from your public graph unless you opt in.',
      bodyAlreadyIncluded:
        'Your private contributions are already counted. Some years are for planning, learning and resting.',
      stepsTitle: 'Show private contributions',
      steps: PRIVATE_CONTRIBUTIONS.steps,
      alt: PRIVATE_CONTRIBUTIONS.alt,
      refresh: PRIVATE_CONTRIBUTIONS.refresh,
      action: 'Watch my year anyway',
    },
    rateLimited: {
      title: 'Lots of people are unwrapping right now',
      body: 'We hit GitHub’s rate limit. Your Wrapped will be ready in a moment.',
      /** Live countdown from `retryAfter` seconds. */
      countdown: (seconds: number) => `Try again in ${formatCountdown(seconds)}`,
      ready: 'Try again now',
    },
    upstreamError: {
      title: 'GitHub didn’t answer in time',
      body: 'This is usually temporary. Give it another go.',
      action: 'Retry',
    },
    /** Featured-only kill switch: uncached lookups are paused. */
    busy: {
      title: 'We’re a little busy right now',
      body: 'Featured profiles still work. Try your username again in a few minutes.',
      action: 'See featured profiles',
    },
    /** Note shown when stale cached data is served during a GitHub problem. */
    stale: (date: string) => `Showing data from ${date}. Fresh numbers are on the way.`,
    /** Generic 404 for unknown routes (P11). */
    pageNotFound: {
      title: 'This page doesn’t exist',
      body: 'Look up a GitHub username to see their year in code.',
      action: 'Go to the start',
    },
  },

  story: {
    toneClean: 'Clean',
    toneRoast: 'Roast',
    toneToggleLabel: 'Copy tone',
    musicOn: 'Music on',
    musicOff: 'Music off',
    pause: 'Pause',
    play: 'Play',
    previous: 'Previous scene',
    next: 'Next scene',
    close: 'Close',
    getVideo: 'Get video',
    replay: 'Watch again',
    makeYours: 'Make your own',
    roleDescription: 'story',
    // Added by P11 (story chrome).
    /** Accessible name of the story region. */
    regionLabel: (login: string) => `@${login}’s year in code`,
    /** Progress-bar seek buttons. */
    sceneOf: (index: number, total: number) => `Scene ${index} of ${total}`,
    previewLandscape: 'Preview 16:9',
    previewPortrait: 'Back to 9:16',
    /** Toast after the GPU context was lost twice (the story continues in the Lite look). */
    liteFallback: 'Switched to a lighter look for this device.',
  },

  inAppBrowser: {
    message: 'Open in Safari/Chrome for reliable video saving',
    copyLink: 'Copy link',
    linkCopied: 'Link copied',
    openInChrome: 'Open in Chrome',
    openInSafari: 'Open in Safari',
    iosHint: 'Or tap ⋯ → Open in browser',
    dismiss: 'Dismiss',
  },

  exportSheet: {
    title: 'Get your video',
    ratioLabel: 'Format',
    ratioPortrait: '9:16 Story/Reel',
    ratioLandscape: '16:9 Widescreen',
    musicLabel: 'Music',
    generate: 'Generate video',
    /** "Generate 16:9" after switching ratio. */
    generateRatio: (ratio: string) => `Generate ${ratio}`,
    renderingScene: (scene: number, total: number) => `Rendering scene ${scene}/${total}`,
    finalizing: 'Finishing your video…',
    retrying: 'Optimizing for your device…',
    keepTabOpen: 'Keep this tab open until your video is ready',
    cancel: 'Cancel',
    share: 'Share / Save video',
    download: 'Download MP4',
    saveToFiles: 'Save to Files',
    copyCaption: 'Copy caption',
    captionCopied: 'Caption copied',
    shareBlocked: 'Couldn’t open sharing. Download the video, then share it from your gallery.',
    failed: 'Something went wrong while making your video.',
    tryAgain: 'Try again',
    pngTitle: 'Your browser can’t make videos yet. Here are your cards.',
    pngShareAll: 'Share all cards',
    pngDownload: (n: number) => `Download card ${n}`,
  },

  meta: {
    /** Landing `<title>`. */
    title: (appName: string, year: number) => `${appName}: your ${year} on GitHub, as a video`,
    description: (year: number) =>
      `Turn your public GitHub ${year} into a short, shareable video. Free, open source, no sign-in.`,
    userTitle: (login: string, year: number, appName: string) =>
      `@${login}’s ${year} on GitHub · ${appName}`,
    userDescription: (login: string, year: number) =>
      `Contributions, streaks, languages and dev archetype for @${login} in ${year}.`,
    errorTitle: (appName: string) => `${appName}: GitHub Wrapped`,
  },
} as const;
