import { describe, expect, it } from 'vitest';
import {
  gestureStep,
  IDLE_GESTURE,
  keyEffect,
  type GestureEffect,
  type GestureEvent,
  type GestureState,
} from '@/hooks/useStoryGestures';

const W = 400;

function feed(events: GestureEvent[], state: GestureState = IDLE_GESTURE) {
  const effects: GestureEffect[] = [];
  for (const ev of events) {
    const step = gestureStep(state, ev);
    state = step.state;
    effects.push(...step.effects);
  }
  return { state, effects };
}

const tap = (x: number, id = 1, t = 0): GestureEvent[] => [
  { type: 'down', id, x, y: 300, t, width: W },
  { type: 'up', id, x, y: 300, t: t + 80 },
];

describe('gesture tracker', () => {
  it('tap on the right 70% → next; on the left 30% → prev', () => {
    expect(feed(tap(W * 0.8)).effects).toEqual(['next']);
    expect(feed(tap(W * 0.31)).effects).toEqual(['next']);
    expect(feed(tap(W * 0.29)).effects).toEqual(['prev']);
    expect(feed(tap(0)).effects).toEqual(['prev']);
  });

  it('hold > 180 ms pauses and the release resumes, without a tap', () => {
    const r = feed([
      { type: 'down', id: 1, x: 300, y: 300, t: 0, width: W },
      { type: 'hold-timer', id: 1 },
      { type: 'up', id: 1, x: 301, y: 302, t: 900 },
    ]);
    expect(r.effects).toEqual(['hold-start', 'hold-end']);
    expect(r.state).toEqual(IDLE_GESTURE);
  });

  it('swipe down > 80 px exits; a sideways drag does nothing', () => {
    expect(
      feed([
        { type: 'down', id: 1, x: 200, y: 100, t: 0, width: W },
        { type: 'move', id: 1, x: 205, y: 160 },
        { type: 'up', id: 1, x: 210, y: 200, t: 150 },
      ]).effects,
    ).toEqual(['exit']);
    expect(
      feed([
        { type: 'down', id: 1, x: 100, y: 100, t: 0, width: W },
        { type: 'up', id: 1, x: 260, y: 190, t: 150 },
      ]).effects,
    ).toEqual([]);
    // Short swipe: no exit, and not a tap.
    expect(
      feed([
        { type: 'down', id: 1, x: 200, y: 100, t: 0, width: W },
        { type: 'up', id: 1, x: 200, y: 150, t: 120 },
      ]).effects,
    ).toEqual([]);
  });
});

describe('keyboard', () => {
  it('maps ← → Space M Esc', () => {
    expect(keyEffect('ArrowLeft')).toBe('prev');
    expect(keyEffect('ArrowRight')).toBe('next');
    expect(keyEffect(' ')).toBe('toggle-pause');
    expect(keyEffect('m')).toBe('mute');
    expect(keyEffect('M')).toBe('mute');
    expect(keyEffect('Escape')).toBe('exit');
    expect(keyEffect('a')).toBeNull();
    expect(keyEffect('Enter')).toBeNull();
  });
});
