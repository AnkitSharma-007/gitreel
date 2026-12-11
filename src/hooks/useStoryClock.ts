'use client';
/**
 * Story clock (plan §5.5): a pure reducer over global story time plus a rAF hook.
 *
 * - The reducer (`clockReducer`) is deterministic and Node-testable: every tap, hold,
 *   keyboard and visibility event becomes a `ClockAction`.
 * - The hook keeps the continuous time in a ref and calls `onFrame(t)` from
 *   `requestAnimationFrame` only when the time changed. React state (`view`) updates only
 *   on discrete changes (scene index, playing, ended), never per frame.
 *
 * Playback stops at the end of the finale (auto-advance stops there).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { DURATION, locate, SCENES, type TimelineVariant } from '@/render/timeline';

/** Why the story is paused. Playback runs only when no reason is set. */
export type PauseReason = 'user' | 'hold' | 'hidden' | 'sheet';

export interface ClockState {
  readonly variant: TimelineVariant;
  /** Global story time (s), in `[0, DURATION[variant]]`. */
  readonly t: number;
  readonly paused: readonly PauseReason[];
  /** The finale finished; the last frame holds. */
  readonly ended: boolean;
}

export type ClockAction =
  | { type: 'tick'; dt: number }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'seek-scene'; index: number }
  | { type: 'pause'; reason: PauseReason }
  | { type: 'resume'; reason: PauseReason }
  /** Space / the pause button. On an ended story it replays. */
  | { type: 'toggle-pause' }
  /** Restart the current scene from `tLocal = 0` (tone change). */
  | { type: 'restart-scene' }
  | { type: 'replay' }
  | { type: 'set-variant'; variant: TimelineVariant };

/** Longest step a single tick may take (s): after jank or a stalled tab, never skip scenes. */
export const MAX_TICK = 0.25;

export function initialClock(variant: TimelineVariant, t = 0): ClockState {
  return { variant, t: clampT(t, variant), paused: [], ended: false };
}

export function isPlaying(s: ClockState): boolean {
  return !s.ended && s.paused.length === 0;
}

export function sceneIndexOf(s: ClockState): number {
  return locate(s.t, s.variant).sceneIndex;
}

export function sceneCountOf(variant: TimelineVariant): number {
  return SCENES[variant].length;
}

function clampT(t: number, variant: TimelineVariant): number {
  if (!Number.isFinite(t)) return 0;
  return Math.min(DURATION[variant], Math.max(0, t));
}

function sceneStart(variant: TimelineVariant, index: number): number {
  const scenes = SCENES[variant];
  const i = Math.min(scenes.length - 1, Math.max(0, Math.trunc(index)));
  return scenes[i]?.start ?? 0;
}

function withoutReason(paused: readonly PauseReason[], r: PauseReason): readonly PauseReason[] {
  return paused.includes(r) ? paused.filter((p) => p !== r) : paused;
}

function at(s: ClockState, t: number): ClockState {
  return { ...s, t: clampT(t, s.variant), ended: false };
}

export function clockReducer(s: ClockState, a: ClockAction): ClockState {
  switch (a.type) {
    case 'tick': {
      if (!isPlaying(s) || !(a.dt > 0)) return s;
      const end = DURATION[s.variant];
      const t = s.t + Math.min(a.dt, MAX_TICK);
      return t >= end ? { ...s, t: end, ended: true } : { ...s, t };
    }
    case 'next': {
      const last = sceneCountOf(s.variant) - 1;
      const i = sceneIndexOf(s);
      if (s.ended || i >= last) return { ...s, t: DURATION[s.variant], ended: true };
      return at(s, sceneStart(s.variant, i + 1));
    }
    case 'prev': {
      const i = sceneIndexOf(s);
      return at(s, sceneStart(s.variant, i - 1));
    }
    case 'seek-scene':
      return at(s, sceneStart(s.variant, a.index));
    case 'pause':
      return s.paused.includes(a.reason) ? s : { ...s, paused: [...s.paused, a.reason] };
    case 'resume': {
      const paused = withoutReason(s.paused, a.reason);
      return paused === s.paused ? s : { ...s, paused };
    }
    case 'toggle-pause':
      if (s.ended) return { ...s, t: 0, ended: false, paused: withoutReason(s.paused, 'user') };
      return s.paused.includes('user')
        ? { ...s, paused: withoutReason(s.paused, 'user') }
        : { ...s, paused: [...s.paused, 'user'] };
    case 'restart-scene':
      return at(s, sceneStart(s.variant, sceneIndexOf(s)));
    case 'replay':
      return { ...s, t: 0, ended: false, paused: withoutReason(s.paused, 'user') };
    case 'set-variant':
      return a.variant === s.variant ? s : { ...initialClock(a.variant), paused: s.paused };
  }
}

/** The discrete part of the clock that React renders. */
export interface ClockView {
  sceneIndex: number;
  sceneCount: number;
  playing: boolean;
  ended: boolean;
  /** Paused by the user (pause button / Space), not by a hold or a hidden tab. */
  userPaused: boolean;
}

export function viewOf(s: ClockState): ClockView {
  return {
    sceneIndex: sceneIndexOf(s),
    sceneCount: sceneCountOf(s.variant),
    playing: isPlaying(s),
    ended: s.ended,
    userPaused: s.paused.includes('user'),
  };
}

function sameView(a: ClockView, b: ClockView): boolean {
  return (
    a.sceneIndex === b.sceneIndex &&
    a.sceneCount === b.sceneCount &&
    a.playing === b.playing &&
    a.ended === b.ended &&
    a.userPaused === b.userPaused
  );
}

export interface StoryClockOptions {
  variant: TimelineVariant;
  /** The clock runs only once the compositor is ready (plan §5.9: no visible pop). */
  enabled: boolean;
  /** Called with the new time whenever it changed (and once when `enabled` turns on). */
  onFrame(t: number, state: ClockState): void;
}

export interface StoryClock {
  view: ClockView;
  /** Current state, for event handlers (never read it during render). */
  stateRef: { readonly current: ClockState };
  dispatch(action: ClockAction): void;
  /** Re-run `onFrame` for the current time (after a resize or a compositor swap). */
  redraw(): void;
}

export function useStoryClock({ variant, enabled, onFrame }: StoryClockOptions): StoryClock {
  const stateRef = useRef<ClockState>(initialClock(variant));
  const [view, setView] = useState<ClockView>(() => viewOf(initialClock(variant)));
  const onFrameRef = useRef(onFrame);
  const enabledRef = useRef(enabled);
  const lastDrawn = useRef<number | null>(null);

  useEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  const sync = useCallback(() => {
    const next = viewOf(stateRef.current);
    setView((prev) => (sameView(prev, next) ? prev : next));
  }, []);

  const draw = useCallback((force: boolean) => {
    const s = stateRef.current;
    if (!enabledRef.current) return;
    if (!force && lastDrawn.current === s.t) return;
    lastDrawn.current = s.t;
    onFrameRef.current(s.t, s);
  }, []);

  const dispatch = useCallback(
    (action: ClockAction) => {
      const next = clockReducer(stateRef.current, action);
      if (next === stateRef.current) return;
      stateRef.current = next;
      draw(false);
      sync();
    },
    [draw, sync],
  );

  const redraw = useCallback(() => draw(true), [draw]);

  useEffect(() => {
    if (stateRef.current.variant !== variant) dispatch({ type: 'set-variant', variant });
  }, [variant, dispatch]);

  // rAF loop: advances time while playing and enabled.
  useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) return;
    draw(true);
    let raf = 0;
    let last: number | null = null;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = last === null ? 0 : (now - last) / 1000;
      last = now;
      const s = stateRef.current;
      if (!isPlaying(s)) return;
      const next = clockReducer(s, { type: 'tick', dt });
      if (next === s) return;
      stateRef.current = next;
      draw(false);
      if (next.ended || sceneIndexOf(next) !== sceneIndexOf(s)) sync();
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      enabledRef.current = false;
    };
  }, [enabled, draw, sync]);

  // Auto-pause while the tab is hidden; resume when it is visible again.
  useEffect(() => {
    const onVisibility = () =>
      dispatch({ type: document.hidden ? 'pause' : 'resume', reason: 'hidden' });
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [dispatch]);

  return { view, stateRef, dispatch, redraw };
}
