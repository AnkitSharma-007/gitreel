import { describe, expect, it } from 'vitest';
import {
  clockReducer,
  initialClock,
  isPlaying,
  sceneIndexOf,
  type ClockAction,
  type ClockState,
} from '@/hooks/useStoryClock';
import { DURATION, SCENES } from '@/render/timeline';

function run(s: ClockState, ...actions: ClockAction[]): ClockState {
  return actions.reduce(clockReducer, s);
}

/** Advance `seconds` in 1/60 s ticks. */
function play(s: ClockState, seconds: number): ClockState {
  let out = s;
  for (let i = 0; i < Math.round(seconds * 60); i++) out = clockReducer(out, { type: 'tick', dt: 1 / 60 });
  return out;
}

describe('story clock', () => {
  it('advances with ticks and crosses scene boundaries', () => {
    const s = play(initialClock('full'), 3.5);
    expect(s.t).toBeCloseTo(3.5, 5);
    expect(sceneIndexOf(s)).toBe(1);
  });

  it('stops at the end of the finale and holds the last frame', () => {
    for (const variant of ['full', 'low-activity'] as const) {
      const s = play(initialClock(variant), DURATION[variant] + 2);
      expect(s.ended).toBe(true);
      expect(s.t).toBe(DURATION[variant]);
      expect(isPlaying(s)).toBe(false);
      expect(sceneIndexOf(s)).toBe(SCENES[variant].length - 1);
      expect(clockReducer(s, { type: 'tick', dt: 0.1 })).toBe(s);
    }
  });

  it('next / prev jump to scene starts; prev on the first scene restarts it', () => {
    let s = initialClock('full');
    s = run(s, { type: 'next' });
    expect(s.t).toBe(SCENES.full[1]!.start);
    s = run(s, { type: 'next' }, { type: 'next' });
    expect(sceneIndexOf(s)).toBe(3);
    s = run(s, { type: 'prev' });
    expect(s.t).toBe(SCENES.full[2]!.start);
    s = run(initialClock('full', 1.2), { type: 'prev' });
    expect(s.t).toBe(0);
  });

  it('pause reasons stack: hold + hidden both have to clear', () => {
    let s = run(initialClock('full'), { type: 'pause', reason: 'hold' }, { type: 'pause', reason: 'hidden' });
    expect(isPlaying(s)).toBe(false);
    s = run(s, { type: 'resume', reason: 'hold' });
    expect(isPlaying(s)).toBe(false);
    s = run(s, { type: 'resume', reason: 'hidden' });
    expect(isPlaying(s)).toBe(true);
    // Paused time does not advance.
    const paused = run(s, { type: 'pause', reason: 'user' }, { type: 'tick', dt: 0.1 });
    expect(paused.t).toBe(s.t);
    // Duplicate pause / unknown resume are no-ops (same object).
    expect(clockReducer(paused, { type: 'pause', reason: 'user' })).toBe(paused);
    expect(clockReducer(paused, { type: 'resume', reason: 'sheet' })).toBe(paused);
  });

  it('set-variant restarts on the other timeline', () => {
    const s = run(initialClock('full', 12), { type: 'set-variant', variant: 'low-activity' });
    expect(s.variant).toBe('low-activity');
    expect(s.t).toBe(0);
  });
});
