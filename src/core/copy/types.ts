/**
 * Copy contract (plan §3.4): the named text slots every scene renders, and the
 * maximum length of each slot.
 *
 * FROZEN CONTRACT (owner P06). Consumed by P08 (placeholder scenes), P11 (story,
 * a11y mirror, state pages), P13/P14 (scenes), P15 (caption) and P16 (OG, metadata).
 * Renaming a slot or lowering a budget needs owner approval (CONTRIBUTING.md, "Stable interfaces").
 *
 * Copy is derived on the client from `(stats, tone)`; it is never part of `WrappedStats`.
 * Scenes must render only these slots plus raw numbers/names from `WrappedStats`
 * (counters, language names in rings, …), never hardcoded strings.
 */
import type { Tone, WrappedStats } from '@/core/types';

/**
 * Scene ids, identical to `SceneId` in `src/render/timeline.ts` (core cannot import
 * render; a unit test keeps the two in sync). `quiet` is the low-activity guide scene.
 */
export const COPY_SCENE_IDS = [
  'opener',
  'heatwave',
  'streak',
  'stack',
  'impact',
  'archetype',
  'finale',
  'quiet',
] as const;
export type CopySceneId = (typeof COPY_SCENE_IDS)[number];

/** Scene order of the 35 s story/video (`SCENES.full`). */
export const FULL_SCENE_ORDER = [
  'opener',
  'heatwave',
  'streak',
  'stack',
  'impact',
  'archetype',
  'finale',
] as const satisfies readonly CopySceneId[];

/** Scene order of the 16 s low-activity story/video (`SCENES['low-activity']`). */
export const LOW_ACTIVITY_SCENE_ORDER = [
  'opener',
  'quiet',
  'archetype',
  'finale',
] as const satisfies readonly CopySceneId[];

/**
 * Maximum length of every slot, in Unicode code points (`[...text].length`).
 * `resolveCopy` guarantees every slot is non-empty and within its budget. The
 * renderer's `fitText` (shrink to a minimum size, then wrap to ≤ 3 lines) is sized
 * against these numbers.
 *
 * Slots, by scene:
 * - `opener`: `kicker`, `handle` (`@login`), `counterLabel` (next to the contributions
 *   counter), `yearLabel` ("{year} so far · through {Mon D}" or "{year}"), `caption`.
 * - `heatwave`: `kicker`, `headline` (active days), `peakDay` (peak-bar callout),
 *   `peakMonth`, `caption`.
 * - `streak`: `kicker`, `counterLabel` (next to the longest-streak counter), `range`
 *   (dates of the longest streak), `current` (current / year-end run), `split`
 *   (weekend vs weekday ring legend), `roastLine` (lands at `CUES.roastLine`; it is a
 *   kind line in Clean tone).
 * - `stack`: `kicker`, `headline`, `topLanguage` (the giant name; "Language-agnostic"
 *   when `languages.top` is empty), `otherLabel` (ring label for `otherShare`), `caption`.
 * - `impact`: `kicker`, `headline`, `commitsLabel` / `mergedLabel` / `reviewsLabel` /
 *   `issuesLabel` (the 4 tile labels, pluralized), `repoKicker`, `repoName`,
 *   `repoCaption`, `starsLabel` (next to the star counter).
 * - `archetype`: `kicker`, `title` (archetype name), `blurb`, `why` ("why this badge?").
 * - `finale`: `kicker`, `headline` (display name), `yearLabel`, `totalLabel`,
 *   `streakLabel`, `languageLabel`, `languageValue`, `starsLabel`, `archetypeName`,
 *   `signoff`, `watermark` (`{siteHost}/{login}`, at `CUES.watermark`), `cta`.
 * - `quiet`: `kicker`, `headline`, `body`, `step1`–`step3` (private-contributions steps),
 *   `alt` (the alternative settings path), `footer`.
 */
export const SLOT_BUDGETS = {
  opener: {
    kicker: 40,
    handle: 40,
    counterLabel: 24,
    yearLabel: 36,
    caption: 72,
  },
  heatwave: {
    kicker: 32,
    headline: 56,
    peakDay: 48,
    peakMonth: 48,
    caption: 90,
  },
  streak: {
    kicker: 32,
    counterLabel: 24,
    range: 40,
    current: 48,
    split: 48,
    roastLine: 100,
  },
  stack: {
    kicker: 32,
    headline: 48,
    topLanguage: 32,
    otherLabel: 16,
    caption: 100,
  },
  impact: {
    kicker: 32,
    headline: 90,
    commitsLabel: 20,
    mergedLabel: 20,
    reviewsLabel: 20,
    issuesLabel: 20,
    repoKicker: 32,
    repoName: 64,
    repoCaption: 64,
    starsLabel: 16,
  },
  archetype: {
    kicker: 32,
    title: 24,
    blurb: 110,
    why: 160,
  },
  finale: {
    kicker: 40,
    headline: 48,
    yearLabel: 36,
    totalLabel: 24,
    streakLabel: 24,
    languageLabel: 24,
    languageValue: 32,
    starsLabel: 24,
    archetypeName: 24,
    signoff: 90,
    watermark: 80,
    cta: 72,
  },
  quiet: {
    kicker: 24,
    headline: 64,
    body: 140,
    step1: 72,
    step2: 72,
    step3: 72,
    alt: 140,
    footer: 64,
  },
} as const satisfies { readonly [S in CopySceneId]: Readonly<Record<string, number>> };

/** Slot names of scene `S`, e.g. `SlotName<'streak'>` = `'kicker' | … | 'roastLine'`. */
export type SlotName<S extends CopySceneId> = keyof (typeof SLOT_BUDGETS)[S] & string;

/** Dotted slot key, e.g. `'opener.kicker'`, `'streak.roastLine'`. */
export type SlotKey = { [S in CopySceneId]: `${S}.${SlotName<S>}` }[CopySceneId];

export type SceneSlots<S extends CopySceneId> = { readonly [K in SlotName<S>]: string };

/** The resolved copy of one scene. Discriminated by `sceneId`. */
export type SceneCopy = {
  [S in CopySceneId]: {
    readonly sceneId: S;
    /**
     * The tone the copy was written in. Always `'clean'` for low-activity users,
     * even when Roast was requested (no roasting a blank canvas).
     */
    readonly tone: Tone;
    readonly slots: SceneSlots<S>;
  };
}[CopySceneId];

export type SceneCopyOf<S extends CopySceneId> = Extract<SceneCopy, { sceneId: S }>;

/** What a slot does when its text exceeds `SLOT_BUDGETS`. */
export type OverflowMode =
  /** Cut to the budget with a trailing `…` (production default). */
  | 'truncate'
  /** Throw a `RangeError` (tests and the preview script). */
  | 'throw';

export interface CopyOptions {
  /** The edition year substituted for `{year}` (`TARGET_YEAR`). */
  year: number;
  /** Site host without protocol, e.g. `gitreel.vercel.app` (see `siteHostFromUrl`). */
  siteHost: string;
  /** `APP_NAME` from `src/config/app.ts`. */
  appName: string;
  /** Locale for the year label date. Default `'en-US'` (copy is English-only). */
  locale?: string;
  /** Default `'truncate'`. */
  overflow?: OverflowMode;
}

/** Input of the share caption (`buildCaption`, plan §5.6). */
export interface CaptionInput extends CopyOptions {
  stats: WrappedStats;
  tone: Tone;
}

/** Hard limit for share captions (fits X/Twitter). */
export const CAPTION_MAX_LENGTH = 280;
