'use client';
/**
 * Story gestures (plan §5.5), as a pure pointer state machine plus a hook that feeds
 * it Pointer Events and keyboard events.
 *
 * - Tap on the left 30% → previous scene; tap on the right 70% → next scene.
 * - Press and hold > 180 ms → pause; release → resume. A hold never counts as a tap.
 * - Swipe down > 80 px → exit.
 * - Keyboard: ← / → change scene, Space pauses, M mutes, Esc exits.
 */
import { useEffect, useRef, type RefObject } from 'react';

export const HOLD_MS = 180;
export const SWIPE_DOWN_PX = 80;
/** Fraction of the stage width that counts as "left". */
export const LEFT_ZONE = 0.3;
/** Movement (px) after which a press is a drag, not a tap or a hold. */
export const MOVE_TOLERANCE_PX = 10;

export type GestureEffect = 'prev' | 'next' | 'hold-start' | 'hold-end' | 'exit';

export type GestureEvent =
  /** `x`/`y` relative to the stage; `width` = stage width at press time. */
  | { type: 'down'; id: number; x: number; y: number; t: number; width: number }
  | { type: 'move'; id: number; x: number; y: number }
  | { type: 'up'; id: number; x: number; y: number; t: number }
  | { type: 'cancel'; id: number }
  /** Fired by the hook `HOLD_MS` after `down`. */
  | { type: 'hold-timer'; id: number };

export interface GestureState {
  readonly press: null | {
    readonly id: number;
    readonly x0: number;
    readonly y0: number;
    readonly t0: number;
    readonly width: number;
    readonly x: number;
    readonly y: number;
    readonly holding: boolean;
  };
}

export const IDLE_GESTURE: GestureState = Object.freeze({ press: null });

export interface GestureStep {
  state: GestureState;
  effects: GestureEffect[];
}

function moved(p: NonNullable<GestureState['press']>, x: number, y: number): number {
  return Math.hypot(x - p.x0, y - p.y0);
}

/** One step of the pointer state machine. Pure. */
export function gestureStep(state: GestureState, ev: GestureEvent): GestureStep {
  const p = state.press;
  switch (ev.type) {
    case 'down':
      // A second finger while one is down is ignored.
      if (p) return { state, effects: [] };
      return {
        state: {
          press: {
            id: ev.id,
            x0: ev.x,
            y0: ev.y,
            t0: ev.t,
            width: ev.width,
            x: ev.x,
            y: ev.y,
            holding: false,
          },
        },
        effects: [],
      };
    case 'move':
      if (!p || p.id !== ev.id) return { state, effects: [] };
      return { state: { press: { ...p, x: ev.x, y: ev.y } }, effects: [] };
    case 'hold-timer':
      if (!p || p.id !== ev.id || p.holding || moved(p, p.x, p.y) > MOVE_TOLERANCE_PX) {
        return { state, effects: [] };
      }
      return { state: { press: { ...p, holding: true } }, effects: ['hold-start'] };
    case 'cancel':
      if (!p || p.id !== ev.id) return { state, effects: [] };
      return { state: IDLE_GESTURE, effects: p.holding ? ['hold-end'] : [] };
    case 'up': {
      if (!p || p.id !== ev.id) return { state, effects: [] };
      const dx = ev.x - p.x0;
      const dy = ev.y - p.y0;
      const effects: GestureEffect[] = [];
      if (p.holding) effects.push('hold-end');
      if (dy > SWIPE_DOWN_PX && dy > Math.abs(dx)) {
        effects.push('exit');
      } else if (
        !p.holding &&
        ev.t - p.t0 < HOLD_MS &&
        moved(p, ev.x, ev.y) <= MOVE_TOLERANCE_PX
      ) {
        effects.push(p.x0 < LEFT_ZONE * p.width ? 'prev' : 'next');
      }
      return { state: IDLE_GESTURE, effects };
    }
  }
}

export type KeyEffect = 'prev' | 'next' | 'toggle-pause' | 'mute' | 'exit';

/** `KeyboardEvent.key` → story command, or null. */
export function keyEffect(key: string): KeyEffect | null {
  switch (key) {
    case 'ArrowLeft':
      return 'prev';
    case 'ArrowRight':
      return 'next';
    case ' ':
    case 'Spacebar':
      return 'toggle-pause';
    case 'm':
    case 'M':
      return 'mute';
    case 'Escape':
    case 'Esc':
      return 'exit';
    default:
      return null;
  }
}

/** Whether a key press on `target` belongs to that element (typing, button activation). */
export function keyBelongsToTarget(key: string, target: EventTarget | null): boolean {
  const el = target as (Element & { isContentEditable?: boolean }) | null;
  if (!el || typeof el.closest !== 'function') return false;
  if (el.isContentEditable || el.closest('input, textarea, select, [contenteditable="true"]')) {
    return true;
  }
  // Space/Enter activate the focused button or link natively.
  return (key === ' ' || key === 'Enter') && !!el.closest('button, a[href], [role="button"]');
}

export interface StoryGestureHandlers {
  onGesture(effect: GestureEffect | KeyEffect): void;
  /** Any user activation (pointer down or a handled key), e.g. to unlock audio. */
  onActivation?(): void;
}

/**
 * Wires `gestureStep` to Pointer Events on `ref` (the tap layer) and `keyEffect` to
 * `keydown` on the window. Only active while `enabled`.
 */
export function useStoryGestures(
  ref: RefObject<HTMLElement | null>,
  handlers: StoryGestureHandlers,
  enabled = true,
): void {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let state = IDLE_GESTURE;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const apply = (ev: GestureEvent) => {
      const step = gestureStep(state, ev);
      state = step.state;
      for (const e of step.effects) handlersRef.current.onGesture(e);
    };
    const clearTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, width: r.width };
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      handlersRef.current.onActivation?.();
      const { x, y, width } = local(e);
      const wasIdle = state.press === null;
      apply({ type: 'down', id: e.pointerId, x, y, t: e.timeStamp, width });
      if (!wasIdle) return;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events in some browsers: capture is optional.
      }
      clearTimer();
      const id = e.pointerId;
      timer = setTimeout(() => apply({ type: 'hold-timer', id }), HOLD_MS);
    };
    const onMove = (e: PointerEvent) => {
      if (!state.press) return;
      const { x, y } = local(e);
      apply({ type: 'move', id: e.pointerId, x, y });
    };
    const onUp = (e: PointerEvent) => {
      clearTimer();
      const { x, y } = local(e);
      apply({ type: 'up', id: e.pointerId, x, y, t: e.timeStamp });
    };
    const onCancel = (e: PointerEvent) => {
      clearTimer();
      apply({ type: 'cancel', id: e.pointerId });
    };
    const onContextMenu = (e: Event) => e.preventDefault();
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      const effect = keyEffect(e.key);
      if (!effect || keyBelongsToTarget(e.key, e.target)) return;
      e.preventDefault();
      handlersRef.current.onActivation?.();
      handlersRef.current.onGesture(effect);
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    el.addEventListener('lostpointercapture', onCancel);
    el.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimer();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancel);
      el.removeEventListener('lostpointercapture', onCancel);
      el.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [ref, enabled]);
}
