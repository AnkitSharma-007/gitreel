/**
 * Story/video timeline (plan §5.4): the single source of scene windows, the beat
 * grid and named cue times, shared by the compositor, the export and the music
 * composer (`scripts/music/compose.ts`).
 *
 * CONSTRAINTS: no imports and only erasable TypeScript syntax (no enums, namespaces
 * or parameter properties), so Node 24 can run it directly with type stripping.
 * Pure: no clock reads.
 *
 * Times are global seconds from the start of the story. Scene windows are
 * half-open `[start, end)`.
 *
 * FROZEN CONTRACT (owner P02). Consumers: P07, P08, P10–P14.
 */

export const FPS = 30;
/** 120 BPM. */
export const BPM = 120;
export const BEAT = 0.5;
/** 4 beats. */
export const BAR = 2.0;
/** Scene transition length. A transition ends on the next scene's downbeat. */
export const TRANSITION = 0.4;

export type TimelineVariant = 'full' | 'low-activity';

export type SceneId =
  | 'opener'
  | 'heatwave'
  | 'streak'
  | 'stack'
  | 'impact'
  | 'archetype'
  | 'finale'
  /** Low-activity "Quiet year?" guide scene. */
  | 'quiet';

export interface SceneWindow {
  readonly index: number;
  readonly id: SceneId;
  /** Global seconds, inclusive. */
  readonly start: number;
  /** Global seconds, exclusive. */
  readonly end: number;
  readonly duration: number;
}

export const DURATION: { readonly [V in TimelineVariant]: number } = {
  full: 35.0,
  'low-activity': 16.0,
};

function windows(spec: readonly (readonly [SceneId, number, number])[]): readonly SceneWindow[] {
  return Object.freeze(
    spec.map(([id, start, end], index) =>
      Object.freeze({ index, id, start, end, duration: end - start }),
    ),
  );
}

export const SCENES: { readonly [V in TimelineVariant]: readonly SceneWindow[] } = Object.freeze({
  full: windows([
    ['opener', 0.0, 5.0],
    ['heatwave', 5.0, 13.0],
    ['streak', 13.0, 18.0],
    ['stack', 18.0, 23.0],
    ['impact', 23.0, 29.0],
    ['archetype', 29.0, 33.0],
    ['finale', 33.0, 35.0],
  ]),
  'low-activity': windows([
    ['opener', 0.0, 3.0],
    ['quiet', 3.0, 9.0],
    ['archetype', 9.0, 13.0],
    ['finale', 13.0, 16.0],
  ]),
});

/** Named times (seconds) of the 35 s story; also the music cue sheet (§5.10). */
export const CUES = Object.freeze({
  start: 0.0,
  /** `@handle` types on. */
  handleTypeOn: 0.5,
  /** Opener counter starts rolling 0 → N (easeOutQuart). */
  counterStart: 1.0,
  /** Counter lands on the beat; particle burst. */
  counterLand: 2.5,
  /** Music drop; Heatwave starts. */
  drop: 5.0,
  /** Camera pulls back to reveal the whole year. */
  skylineReveal: 10.0,
  /** Groove section; Streak starts. */
  groove: 13.0,
  /** Streak roast/clean line lands. */
  roastLine: 15.5,
  /** Arpeggio enters; Stack starts (mid-bar: on the beat, half a bar after a downbeat). */
  arp: 18.0,
  /** Build; Impact starts. */
  build: 23.0,
  /** Impact hit; Archetype starts. */
  hit: 29.0,
  /** Outro; Finale starts. */
  outro: 33.0,
  /** Watermark `{siteHost}/{login}` appears. */
  watermark: 33.5,
  end: 35.0,
} as const);

/** Named times (seconds) of the 16 s low-activity story and music edit. */
export const LOW_ACTIVITY_CUES = Object.freeze({
  start: 0.0,
  handleTypeOn: 0.5,
  counterStart: 1.0,
  counterLand: 2.5,
  /** Music drop; "Quiet year?" guide starts. */
  drop: 3.0,
  /** Impact hit; Archetype (`quiet-builder`) starts. */
  hit: 9.0,
  /** Outro; Finale starts. */
  outro: 13.0,
  watermark: 14.0,
  end: 16.0,
} as const);

export const CUES_BY_VARIANT = Object.freeze({
  full: CUES,
  'low-activity': LOW_ACTIVITY_CUES,
} as const);

export function variantFor(lowActivity: boolean): TimelineVariant {
  return lowActivity ? 'low-activity' : 'full';
}

/** Total frames: 1050 (35 s) / 480 (16 s) at 30 fps. */
export function frameCount(variant: TimelineVariant): number {
  return Math.round(DURATION[variant] * FPS);
}

/** Time of the start of frame `frame` (seconds). */
export function frameTime(frame: number): number {
  return frame / FPS;
}

/** The frame containing time `t` (floor; tolerant to float error). */
export function frameAt(t: number): number {
  return Math.floor(t * FPS + 1e-6);
}

/** Whether `t` falls exactly on the beat grid (within 1 µs). */
export function isOnBeat(t: number): boolean {
  const k = t / BEAT;
  return Math.abs(k - Math.round(k)) < 2e-6;
}

export interface TransitionInfo {
  /** Index of the outgoing scene. */
  fromIndex: number;
  /** Index of the incoming scene. */
  toIndex: number;
  fromId: SceneId;
  toId: SceneId;
  /** Global seconds: `toStart - TRANSITION`. */
  start: number;
  /** Global seconds: the incoming scene's start (its downbeat). */
  end: number;
  /** 0 → 1 across the transition. */
  progress: number;
}

export interface Located {
  /** `t` clamped to `[0, DURATION]` (`NaN` → 0). */
  t: number;
  sceneIndex: number;
  sceneId: SceneId;
  /** Seconds since the scene started, in `[0, duration]`. */
  tLocal: number;
  /** `tLocal / duration`, in `[0, 1]`. */
  progress: number;
  /** Set during the `TRANSITION` seconds before the next scene starts. */
  transition?: TransitionInfo;
}

function clampTime(t: number, variant: TimelineVariant): number {
  if (!Number.isFinite(t)) return t === Infinity ? DURATION[variant] : 0;
  return Math.min(DURATION[variant], Math.max(0, t));
}

/**
 * The transition in progress at `t`, or `null`. The transition into scene k covers
 * `[start_k − TRANSITION, start_k)` and belongs to scene k − 1. There is none into
 * the first scene and none out of the last one.
 */
export function inTransition(t: number, variant: TimelineVariant): TransitionInfo | null {
  const ct = clampTime(t, variant);
  const scenes = SCENES[variant];
  for (let k = 1; k < scenes.length; k++) {
    const to = scenes[k] as SceneWindow;
    const from = scenes[k - 1] as SceneWindow;
    const start = to.start - TRANSITION;
    if (ct >= start && ct < to.start) {
      return {
        fromIndex: from.index,
        toIndex: to.index,
        fromId: from.id,
        toId: to.id,
        start,
        end: to.start,
        progress: (ct - start) / TRANSITION,
      };
    }
  }
  return null;
}

/**
 * The scene at global time `t`. Times before 0 clamp to 0; times at or after the end
 * clamp to the last scene's final state (`tLocal = duration`).
 */
export function locate(t: number, variant: TimelineVariant): Located {
  const ct = clampTime(t, variant);
  const scenes = SCENES[variant];
  let scene = scenes[scenes.length - 1] as SceneWindow;
  for (const s of scenes) {
    if (ct < s.end) {
      scene = s;
      break;
    }
  }
  const tLocal = Math.min(scene.duration, Math.max(0, ct - scene.start));
  const located: Located = {
    t: ct,
    sceneIndex: scene.index,
    sceneId: scene.id,
    tLocal,
    progress: tLocal / scene.duration,
  };
  const transition = inTransition(ct, variant);
  if (transition) located.transition = transition;
  return located;
}
