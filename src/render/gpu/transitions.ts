/**
 * Per-boundary scene transitions (plan §5.4): which post-pass transition runs into each
 * scene, and the short chromatic "impact frame" after the Archetype hit. Pure: no
 * `three`, safe to import anywhere (tests, scenes, the Lite path).
 *
 * The kind is chosen by the incoming scene (`TransitionInfo.toId`), so the full and
 * low-activity stories share the mapping.
 */
import type { SceneId, TransitionInfo } from '../timeline';

/** Transition ids understood by the post pass (`shaders/transition.ts`). */
export const TRANSITION_KINDS = ['crossfade', 'zoom-blur', 'luma-wipe', 'chroma-split'] as const;
export type TransitionKind = (typeof TRANSITION_KINDS)[number];

export interface TransitionSpec {
  kind: TransitionKind;
  /**
   * Direction in uv space (x right, y up): the wipe front travels this way; the chroma
   * split offsets along it. Unit length (or `[0, 0]` for radial kinds).
   */
  dir: readonly [number, number];
}

/** Transition into each scene. Opener has none (it starts the story). */
export const TRANSITION_INTO: Readonly<Record<SceneId, TransitionSpec>> = Object.freeze({
  opener: { kind: 'crossfade', dir: [0, 0] },
  heatwave: { kind: 'zoom-blur', dir: [0, 0] }, // the drop: punch into the skyline
  streak: { kind: 'luma-wipe', dir: [0, 1] }, // bright areas lead, front rises
  stack: { kind: 'luma-wipe', dir: [1, 0] }, // front sweeps left → right
  impact: { kind: 'zoom-blur', dir: [0, 0] }, // the build
  archetype: { kind: 'chroma-split', dir: [1, 0] }, // the hit
  finale: { kind: 'luma-wipe', dir: [0, -1] }, // front falls into the outro
  quiet: { kind: 'zoom-blur', dir: [0, 0] }, // low-activity: the drop
});

/** Shader id of a kind (`uKind`). */
export function transitionId(kind: TransitionKind): number {
  return TRANSITION_KINDS.indexOf(kind);
}

/** The transition for a boundary. */
export function transitionFor(info: Pick<TransitionInfo, 'toId'>): TransitionSpec {
  return TRANSITION_INTO[info.toId];
}

/** Seconds of the chromatic impact frame after a `chroma-split` lands. */
export const IMPACT_AFTERGLOW = 0.3;

/**
 * Residual chromatic split (0–1) at `tLocal` seconds into `sceneId`: the "impact
 * frame" right after a chroma-split transition lands on the downbeat. 0 elsewhere.
 */
export function impactAfterglow(sceneId: SceneId, tLocal: number): number {
  if (TRANSITION_INTO[sceneId].kind !== 'chroma-split') return 0;
  if (!(tLocal >= 0) || tLocal >= IMPACT_AFTERGLOW) return 0;
  const k = 1 - tLocal / IMPACT_AFTERGLOW;
  return k * k;
}
