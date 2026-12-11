/**
 * Pure story logic shared by `WrappedExperience` / `StoryPlayer` and the unit tests
 * (tests/unit/story). No React, no DOM, no network.
 */
import { APP_NAME, getSiteUrl, TARGET_YEAR, WRAPPED_FRESH_TTL_SECONDS } from '@/config/app';
import { formatNumber, resolveCopy, siteHostFromUrl, type SceneCopy } from '@/core/copy';
import type { Tone, WrappedStats } from '@/core/types';
import { SCENE_REGISTRY } from '@/render/scenes';
import { locate, SCENES, type SceneId, type TimelineVariant } from '@/render/timeline';
import type { ClockAction } from '@/hooks/useStoryClock';
import type { GestureEffect, KeyEffect } from '@/hooks/useStoryGestures';

// ── Tone ↔ URL ───────────────────────────────────────────────────────────

export const TONE_PARAM = 'tone';

/** `?tone=roast` → Roast; anything else → Clean. */
export function toneFromSearch(search: string | URLSearchParams | null | undefined): Tone {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  return params?.get(TONE_PARAM) === 'roast' ? 'roast' : 'clean';
}

/**
 * `search` with the tone applied: `tone=roast` for Roast, no `tone` param for Clean
 * (the default). Other params are kept. Returns `''` or a string starting with `?`.
 */
export function searchWithTone(search: string, tone: Tone): string {
  const params = new URLSearchParams(search);
  if (tone === 'roast') params.set(TONE_PARAM, 'roast');
  else params.delete(TONE_PARAM);
  const s = params.toString();
  return s ? `?${s}` : '';
}

/** The story's copy: `resolveCopy` with the site host and app name. Pure. */
export function storyCopy(stats: WrappedStats, tone: Tone): SceneCopy[] {
  return resolveCopy(stats, tone, {
    year: TARGET_YEAR,
    siteHost: siteHostFromUrl(getSiteUrl()),
    appName: APP_NAME,
    overflow: 'truncate',
  });
}

export interface ToneSwitch {
  tone: Tone;
  /** The new `location.search` (for `history.replaceState`). */
  search: string;
  copy: SceneCopy[];
}

/**
 * A tone change: new URL state and new copy, computed locally. No network request is
 * made; the compositor is rebuilt from the same `WrappedStats`.
 */
export function switchTone(stats: WrappedStats, search: string, tone: Tone): ToneSwitch {
  return { tone, search: searchWithTone(search, tone), copy: storyCopy(stats, tone) };
}

// ── Accessibility mirror ─────────────────────────────────────────────────

/** Slots that are decoration (or merged into another slot) in the `aria-live` mirror. */
const A11Y_SKIP = new Set(['watermark', 'cta', 'finale.languageValue']);

/**
 * `*Label` slots name a number the scene draws from the stats; the mirror reads them
 * together ("416 contributions"). `null` = nothing to read (e.g. no top repo).
 */
const A11Y_VALUES: Readonly<Record<string, (s: WrappedStats) => number | null>> = {
  'opener.counterLabel': (s) => s.totals.contributions,
  'streak.counterLabel': (s) => s.streaks.longest.length,
  'impact.commitsLabel': (s) => s.totals.commits,
  'impact.mergedLabel': (s) => s.totals.mergedPullRequests,
  'impact.reviewsLabel': (s) => s.totals.reviews,
  'impact.issuesLabel': (s) => s.totals.issues,
  'impact.starsLabel': (s) => s.topRepo?.stars ?? null,
  'finale.totalLabel': (s) => s.totals.contributions,
  'finale.streakLabel': (s) => s.streaks.longest.length,
  'finale.starsLabel': (s) => s.topRepo?.stars ?? null,
};

/** A scene's copy as one readable string, in slot order (`SceneA11yText`). */
export function a11yText(copy: SceneCopy | undefined, stats?: WrappedStats): string {
  if (!copy) return '';
  const slots = copy.slots as Record<string, string>;
  const parts: string[] = [];
  for (const [slot, raw] of Object.entries(slots)) {
    const key = `${copy.sceneId}.${slot}`;
    let value = raw.trim();
    if (A11Y_SKIP.has(slot) || A11Y_SKIP.has(key) || !value) continue;
    const number = A11Y_VALUES[key];
    if (number) {
      if (!stats) continue;
      const n = number(stats);
      if (n === null) continue;
      value = `${formatNumber(n)} ${value}`;
    } else if (key === 'finale.languageLabel') {
      value = `${value}: ${slots.languageValue ?? ''}`.trim();
    }
    parts.push(/[.!?…:]$/.test(value) ? value : `${value}.`);
  }
  return parts.join(' ');
}

/** The copy of the scene shown at `sceneIndex`. */
export function copyAt(
  copy: readonly SceneCopy[],
  variant: TimelineVariant,
  sceneIndex: number,
): SceneCopy | undefined {
  const id = SCENES[variant][sceneIndex]?.id;
  return copy.find((c) => c.sceneId === id);
}

// ── Reduced motion ───────────────────────────────────────────────────────

/**
 * The time the compositor draws for story time `t`. With reduced motion (plan §5.4,
 * story only) every scene holds its hero frame (`SceneModule.heroTime`: counters at
 * their final value, nothing moving), so transitions become cuts that the player
 * softens with a 200 ms fade. The export always uses full motion.
 */
export function renderTime(
  t: number,
  variant: TimelineVariant,
  reducedMotion: boolean,
  heroTimeOf: (id: SceneId) => number = (id) => SCENE_REGISTRY[id].heroTime,
): number {
  if (!reducedMotion) return t;
  const loc = locate(t, variant);
  const scene = SCENES[variant][loc.sceneIndex];
  if (!scene) return t;
  const hero = Math.min(Math.max(0, heroTimeOf(scene.id)), scene.duration - 1e-3);
  return scene.start + hero;
}

// ── Stale data note ──────────────────────────────────────────────────────

/**
 * Whether the story should show the "Showing data from {date}" note. The page is
 * ISR-cached for 12 h on top of the service's 12 h fresh window, so data up to their
 * sum is normal. Anything older means GitHub could not be reached for a while.
 */
export const STALE_NOTE_AFTER_SECONDS = WRAPPED_FRESH_TTL_SECONDS + 43_200;

export function isStaleForDisplay(stats: WrappedStats, nowMs: number): boolean {
  if (stats.isYearComplete) return false;
  const age = (nowMs - Date.parse(stats.generatedAt)) / 1000;
  return Number.isFinite(age) && age > STALE_NOTE_AFTER_SECONDS;
}

// ── Audio ────────────────────────────────────────────────────────────────

/** Audio drift (s) tolerated before re-seeking (Phase 4 acceptance: ±150 ms). */
export const AUDIO_DRIFT_S = 0.15;

export const AUDIO_SRC: { readonly [V in TimelineVariant]: string } = Object.freeze({
  full: '/audio/music-28s.m4a',
  'low-activity': '/audio/music-16s.m4a',
});

export const AUDIO_PREF_KEY = 'gitreel:audio:v1';

export interface AudioSnapshot {
  /** The user wants music (and has made a gesture). */
  wanted: boolean;
  storyPlaying: boolean;
  storyTime: number;
  audioPaused: boolean;
  audioTime: number;
  /** Audio duration (s), or NaN before metadata. */
  audioDuration: number;
}

export type AudioCommand =
  | { type: 'none' }
  | { type: 'pause' }
  | { type: 'play'; at: number }
  | { type: 'seek'; at: number };

/** What the `<audio>` element should do to follow the story clock. Pure. */
export function audioCommand(s: AudioSnapshot): AudioCommand {
  const shouldPlay = s.wanted && s.storyPlaying;
  const pastEnd = Number.isFinite(s.audioDuration) && s.storyTime >= s.audioDuration;
  if (!shouldPlay || pastEnd) return s.audioPaused ? { type: 'none' } : { type: 'pause' };
  if (s.audioPaused) return { type: 'play', at: s.storyTime };
  if (Math.abs(s.audioTime - s.storyTime) > AUDIO_DRIFT_S) return { type: 'seek', at: s.storyTime };
  return { type: 'none' };
}

/** Reads the stored music preference. Storage may throw (private mode): default off. */
export function readAudioPref(storage: Pick<Storage, 'getItem'> | null | undefined): boolean {
  try {
    return storage?.getItem(AUDIO_PREF_KEY) === 'on';
  } catch {
    return false;
  }
}

export function writeAudioPref(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  on: boolean,
): void {
  try {
    storage?.setItem(AUDIO_PREF_KEY, on ? 'on' : 'off');
  } catch {
    // Private mode / quota: the preference just isn't remembered.
  }
}

// ── Gestures → clock ─────────────────────────────────────────────────────

/** The clock action for a gesture or key, or null for player-level effects (exit, mute). */
export function clockActionFor(effect: GestureEffect | KeyEffect): ClockAction | null {
  switch (effect) {
    case 'prev':
      return { type: 'prev' };
    case 'next':
      return { type: 'next' };
    case 'hold-start':
      return { type: 'pause', reason: 'hold' };
    case 'hold-end':
      return { type: 'resume', reason: 'hold' };
    case 'toggle-pause':
      return { type: 'toggle-pause' };
    case 'exit':
    case 'mute':
      return null;
  }
}
