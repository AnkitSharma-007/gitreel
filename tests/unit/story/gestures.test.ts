import { describe, expect, it } from 'vitest';
import { clockActionFor } from '@/components/story/story-model';
import {
  clockReducer,
  initialClock,
  isPlaying,
  sceneIndexOf,
  type ClockState,
} from '@/hooks/useStoryClock';
import {
  gestureStep,
  HOLD_MS,
  IDLE_GESTURE,
  keyBelongsToTarget,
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

/** Applies gesture effects to a clock, like StoryPlayer does. */
function applyAll(clock: ClockState, effects: readonly string[]): { clock: ClockState; exit: boolean } {
  let exit = false;
  for (const e of effects) {
    if (e === 'exit') exit = true;
    const action = clockActionFor(e as GestureEffect);
    if (action) clock = clockReducer(clock, action);
  }
  return { clock, exit };
}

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

  it('a long press whose timer never fired is not a tap either', () => {
    const r = feed([
      { type: 'down', id: 1, x: 300, y: 300, t: 0, width: W },
      { type: 'up', id: 1, x: 300, y: 300, t: HOLD_MS + 20 },
    ]);
    expect(r.effects).toEqual([]);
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

  it('a slow swipe that started holding resumes and exits', () => {
    const r = feed([
      { type: 'down', id: 1, x: 200, y: 100, t: 0, width: W },
      { type: 'hold-timer', id: 1 },
      { type: 'move', id: 1, x: 200, y: 250 },
      { type: 'up', id: 1, x: 200, y: 260, t: 700 },
    ]);
    expect(r.effects).toEqual(['hold-start', 'hold-end', 'exit']);
  });

  it('a hold timer after the finger moved does not pause', () => {
    const r = feed([
      { type: 'down', id: 1, x: 200, y: 100, t: 0, width: W },
      { type: 'move', id: 1, x: 200, y: 140 },
      { type: 'hold-timer', id: 1 },
    ]);
    expect(r.effects).toEqual([]);
  });

  it('pointercancel during a hold resumes', () => {
    const r = feed([
      { type: 'down', id: 1, x: 200, y: 100, t: 0, width: W },
      { type: 'hold-timer', id: 1 },
      { type: 'cancel', id: 1 },
    ]);
    expect(r.effects).toEqual(['hold-start', 'hold-end']);
  });

  it('ignores a second pointer and events for other pointer ids', () => {
    const r = feed([
      { type: 'down', id: 1, x: 300, y: 300, t: 0, width: W },
      { type: 'down', id: 2, x: 10, y: 300, t: 10, width: W },
      { type: 'up', id: 2, x: 10, y: 300, t: 60 },
      { type: 'hold-timer', id: 2 },
      { type: 'up', id: 1, x: 300, y: 300, t: 90 },
    ]);
    expect(r.effects).toEqual(['next']);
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

  it('leaves typing and native button activation alone', () => {
    const el = (match: string | null, editable = false) =>
      ({
        isContentEditable: editable,
        closest: (sel: string) => (match && sel.includes(match) ? {} : null),
      }) as unknown as EventTarget;
    expect(keyBelongsToTarget('m', el('input'))).toBe(true);
    expect(keyBelongsToTarget('ArrowLeft', el(null, true))).toBe(true);
    expect(keyBelongsToTarget(' ', el('button'))).toBe(true);
    expect(keyBelongsToTarget('ArrowRight', el('button'))).toBe(false);
    expect(keyBelongsToTarget(' ', el(null))).toBe(false);
    expect(keyBelongsToTarget(' ', null)).toBe(false);
  });
});

describe('gestures drive the story', () => {
  it('tap right / left changes the scene', () => {
    let clock = initialClock('full');
    ({ clock } = applyAll(clock, feed(tap(W * 0.9)).effects));
    expect(sceneIndexOf(clock)).toBe(1);
    ({ clock } = applyAll(clock, feed(tap(W * 0.9)).effects));
    expect(sceneIndexOf(clock)).toBe(2);
    ({ clock } = applyAll(clock, feed(tap(W * 0.1)).effects));
    expect(sceneIndexOf(clock)).toBe(1);
    ({ clock } = applyAll(clock, [keyEffect('ArrowRight')!]));
    expect(sceneIndexOf(clock)).toBe(2);
  });

  it('hold pauses and release resumes', () => {
    let clock = initialClock('full', 4);
    const down: GestureEvent[] = [
      { type: 'down', id: 7, x: 300, y: 300, t: 0, width: W },
      { type: 'hold-timer', id: 7 },
    ];
    const held = feed(down);
    ({ clock } = applyAll(clock, held.effects));
    expect(isPlaying(clock)).toBe(false);
    expect(sceneIndexOf(clockReducer(clock, { type: 'tick', dt: 0.2 }))).toBe(1);
    const released = feed([{ type: 'up', id: 7, x: 300, y: 300, t: 1200 }], held.state);
    ({ clock } = applyAll(clock, released.effects));
    expect(isPlaying(clock)).toBe(true);
    expect(clock.t).toBe(4);
  });

  it('Esc and swipe-down exit; Space pauses', () => {
    expect(applyAll(initialClock('full'), [keyEffect('Escape')!]).exit).toBe(true);
    const swipe = feed([
      { type: 'down', id: 1, x: 200, y: 100, t: 0, width: W },
      { type: 'up', id: 1, x: 200, y: 260, t: 140 },
    ]);
    expect(applyAll(initialClock('full'), swipe.effects).exit).toBe(true);
    const paused = applyAll(initialClock('full'), [keyEffect(' ')!]).clock;
    expect(isPlaying(paused)).toBe(false);
  });
});
