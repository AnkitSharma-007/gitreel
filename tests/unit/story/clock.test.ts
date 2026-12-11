import { describe, expect, it } from 'vitest';
import {
  clockReducer,
  initialClock,
  isPlaying,
  MAX_TICK,
  sceneIndexOf,
  viewOf,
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
  it('starts at t=0 on the first scene, playing', () => {
    const s = initialClock('full');
    expect(s.t).toBe(0);
    expect(sceneIndexOf(s)).toBe(0);
    expect(isPlaying(s)).toBe(true);
    expect(viewOf(s)).toEqual({
      sceneIndex: 0,
      sceneCount: 7,
      playing: true,
      ended: false,
      userPaused: false,
    });
    expect(viewOf(initialClock('low-activity')).sceneCount).toBe(4);
  });

  it('advances with ticks and crosses scene boundaries', () => {
    const s = play(initialClock('full'), 3.5);
    expect(s.t).toBeCloseTo(3.5, 5);
    expect(sceneIndexOf(s)).toBe(1);
  });

  it('caps a single tick so a stalled tab never skips scenes', () => {
    const s = clockReducer(initialClock('full'), { type: 'tick', dt: 10 });
    expect(s.t).toBe(MAX_TICK);
  });

  it('ignores zero, negative and NaN ticks', () => {
    const s = initialClock('full');
    expect(clockReducer(s, { type: 'tick', dt: 0 })).toBe(s);
    expect(clockReducer(s, { type: 'tick', dt: -1 })).toBe(s);
    expect(clockReducer(s, { type: 'tick', dt: Number.NaN })).toBe(s);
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

  it('next on the finale ends the story; prev from the end goes back one scene', () => {
    let s = run(initialClock('full'), { type: 'seek-scene', index: 6 });
    expect(sceneIndexOf(s)).toBe(6);
    s = run(s, { type: 'next' });
    expect(s.ended).toBe(true);
    s = run(s, { type: 'prev' });
    expect(s.ended).toBe(false);
    expect(s.t).toBe(SCENES.full[5]!.start);
  });

  it('a tap inside a transition window goes relative to the outgoing scene', () => {
    // 8.8 s is inside the 0.4 s transition into Streak (9.0 s); it still belongs to Heatwave.
    const s = run(initialClock('full', 8.8), { type: 'next' });
    expect(s.t).toBe(9);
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

  it('toggle-pause pauses and resumes; on an ended story it replays', () => {
    let s = run(initialClock('full'), { type: 'toggle-pause' });
    expect(viewOf(s).userPaused).toBe(true);
    s = run(s, { type: 'toggle-pause' });
    expect(isPlaying(s)).toBe(true);
    const ended = play(initialClock('low-activity'), 20);
    const replayed = run(ended, { type: 'toggle-pause' });
    expect(replayed.t).toBe(0);
    expect(isPlaying(replayed)).toBe(true);
  });

  it('restart-scene goes back to the start of the current scene (tone change)', () => {
    const s = run(initialClock('full', 15.2), { type: 'restart-scene' });
    expect(s.t).toBe(13);
  });

  it('replay clears the user pause but keeps other reasons', () => {
    const s = run(
      initialClock('full', 20),
      { type: 'pause', reason: 'user' },
      { type: 'pause', reason: 'sheet' },
      { type: 'replay' },
    );
    expect(s.t).toBe(0);
    expect(s.paused).toEqual(['sheet']);
  });

  it('set-variant restarts on the other timeline', () => {
    const s = run(initialClock('full', 12), { type: 'set-variant', variant: 'low-activity' });
    expect(s.variant).toBe('low-activity');
    expect(s.t).toBe(0);
  });

  it('seek-scene clamps out-of-range indices', () => {
    expect(run(initialClock('full'), { type: 'seek-scene', index: 99 }).t).toBe(25);
    expect(run(initialClock('full', 5), { type: 'seek-scene', index: -3 }).t).toBe(0);
  });
});
