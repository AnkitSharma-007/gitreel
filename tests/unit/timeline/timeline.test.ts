import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  BAR,
  BEAT,
  BPM,
  CUES,
  CUES_BY_VARIANT,
  DURATION,
  FPS,
  frameAt,
  frameCount,
  frameTime,
  inTransition,
  isOnBeat,
  locate,
  LOW_ACTIVITY_CUES,
  SCENES,
  TRANSITION,
  variantFor,
  type TimelineVariant,
} from '@/render/timeline';

const VARIANTS: TimelineVariant[] = ['full', 'low-activity'];

describe('timeline constants', () => {
  it('uses 30 fps at 120 BPM', () => {
    expect({ FPS, BPM, BEAT, BAR, TRANSITION }).toEqual({
      FPS: 30,
      BPM: 120,
      BEAT: 0.5,
      BAR: 2,
      TRANSITION: 0.4,
    });
    expect(60 / BPM).toBe(BEAT);
    expect(BAR).toBe(4 * BEAT);
    expect(DURATION).toEqual({ full: 28, 'low-activity': 16 });
    expect(frameCount('full')).toBe(840);
    expect(frameCount('low-activity')).toBe(480);
  });

  it('has the §5.4 scene windows', () => {
    expect(SCENES.full.map((s) => [s.id, s.start, s.end])).toEqual([
      ['opener', 0, 3],
      ['heatwave', 3, 9],
      ['streak', 9, 13],
      ['stack', 13, 17],
      ['impact', 17, 21],
      ['archetype', 21, 25],
      ['finale', 25, 28],
    ]);
    expect(SCENES['low-activity'].map((s) => [s.id, s.start, s.end])).toEqual([
      ['opener', 0, 3],
      ['quiet', 3, 9],
      ['archetype', 9, 13],
      ['finale', 13, 16],
    ]);
  });

  it.each(VARIANTS)('%s windows are contiguous, beat-aligned and sum to the duration', (v) => {
    const scenes = SCENES[v];
    expect(scenes.reduce((a, s) => a + s.duration, 0)).toBeCloseTo(DURATION[v], 9);
    expect(scenes[0]!.start).toBe(0);
    expect(scenes.at(-1)!.end).toBe(DURATION[v]);
    scenes.forEach((s, i) => {
      expect(s.index).toBe(i);
      if (i > 0) expect(s.start).toBe(scenes[i - 1]!.end);
      expect(isOnBeat(s.start)).toBe(true);
      expect(isOnBeat(s.end)).toBe(true);
      expect(Number.isInteger(s.start * FPS)).toBe(true);
    });
    expect(Object.isFrozen(scenes)).toBe(true);
  });

  it('has named cues on the beat grid', () => {
    expect(CUES).toMatchObject({
      drop: 3,
      hit: 21,
      watermark: 26,
      end: 28,
      counterLand: 2.5,
      roastLine: 11,
    });
    expect(LOW_ACTIVITY_CUES).toMatchObject({ drop: 3, hit: 9, outro: 13, end: 16 });
    for (const v of VARIANTS) {
      for (const [name, t] of Object.entries(CUES_BY_VARIANT[v])) {
        expect(isOnBeat(t), `${v}.${name}`).toBe(true);
        expect(t).toBeLessThanOrEqual(DURATION[v]);
      }
    }
    expect(CUES.hit).toBe(SCENES.full.find((s) => s.id === 'archetype')!.start);
    expect(LOW_ACTIVITY_CUES.hit).toBe(
      SCENES['low-activity'].find((s) => s.id === 'archetype')!.start,
    );
    expect(isOnBeat(0.25)).toBe(false);
  });

  it('converts frames and times', () => {
    expect(frameTime(90)).toBe(3);
    expect(frameAt(3)).toBe(90);
    expect(frameAt(0.1 + 0.2)).toBe(9);
    expect(frameAt(27.999)).toBe(839);
    expect(variantFor(true)).toBe('low-activity');
    expect(variantFor(false)).toBe('full');
  });
});

describe('locate', () => {
  it('is correct at the boundaries', () => {
    expect(locate(0, 'full')).toEqual({
      t: 0,
      sceneIndex: 0,
      sceneId: 'opener',
      tLocal: 0,
      progress: 0,
    });
    expect(locate(3.0, 'full')).toMatchObject({ sceneIndex: 1, sceneId: 'heatwave', tLocal: 0 });
    expect(locate(2.999, 'full')).toMatchObject({ sceneIndex: 0, sceneId: 'opener' });
    const end = locate(27.999, 'full');
    expect(end).toMatchObject({ sceneIndex: 6, sceneId: 'finale' });
    expect(end.tLocal).toBeCloseTo(2.999, 9);
    expect(end.transition).toBeUndefined();
  });

  it('clamps outside [0, duration]', () => {
    expect(locate(28.0, 'full')).toEqual({
      t: 28,
      sceneIndex: 6,
      sceneId: 'finale',
      tLocal: 3,
      progress: 1,
    });
    expect(locate(99, 'full')).toMatchObject({ t: 28, sceneId: 'finale', progress: 1 });
    expect(locate(Infinity, 'full')).toMatchObject({ t: 28, sceneId: 'finale' });
    expect(locate(-1, 'full')).toMatchObject({ t: 0, sceneId: 'opener', tLocal: 0 });
    expect(locate(Number.NaN, 'full')).toMatchObject({ t: 0, sceneId: 'opener' });
    expect(locate(16, 'low-activity')).toMatchObject({ sceneId: 'finale', tLocal: 3, progress: 1 });
  });

  it('locates every frame of both variants in a valid scene', () => {
    for (const v of VARIANTS) {
      let last = 0;
      for (let f = 0; f < frameCount(v); f++) {
        const l = locate(frameTime(f), v);
        expect(l.sceneIndex).toBeGreaterThanOrEqual(last);
        expect(l.progress).toBeGreaterThanOrEqual(0);
        expect(l.progress).toBeLessThan(1);
        last = l.sceneIndex;
      }
      expect(last).toBe(SCENES[v].length - 1);
    }
  });

  it('reports the transition into the next scene', () => {
    const l = locate(8.8, 'full');
    expect(l.sceneId).toBe('heatwave');
    expect(l.transition).toMatchObject({
      fromId: 'heatwave',
      toId: 'streak',
      fromIndex: 1,
      toIndex: 2,
      end: 9,
    });
    expect(l.transition!.start).toBeCloseTo(8.6, 9);
    expect(l.transition!.progress).toBeCloseTo(0.5, 9);
  });
});

describe('inTransition', () => {
  it.each(VARIANTS)(
    '%s: covers exactly [start − 0.4, start) of every scene after the first',
    (v) => {
      const scenes = SCENES[v];
      expect(inTransition(0, v)).toBeNull();
      expect(inTransition(0.2, v)).toBeNull();
      for (const s of scenes.slice(1)) {
        const before = inTransition(s.start - TRANSITION - 0.001, v);
        expect(before).toBeNull();
        const at = inTransition(s.start - TRANSITION, v);
        expect(at).toMatchObject({ toIndex: s.index, toId: s.id, end: s.start });
        expect(at!.progress).toBeCloseTo(0, 9);
        expect(inTransition(s.start - 0.001, v)!.progress).toBeGreaterThan(0.99);
        expect(inTransition(s.start, v)).toBeNull();
      }
      expect(inTransition(DURATION[v], v)).toBeNull();
      expect(inTransition(DURATION[v] - 0.1, v)).toBeNull();
    },
  );

  it('matches the low-activity order', () => {
    expect(inTransition(8.7, 'low-activity')).toMatchObject({ fromId: 'quiet', toId: 'archetype' });
    expect(inTransition(12.9, 'low-activity')).toMatchObject({
      fromId: 'archetype',
      toId: 'finale',
    });
  });
});

describe('Node type stripping', () => {
  it('imports src/render/timeline.ts with plain node (P07 requirement)', () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const out = execFileSync(
      process.execPath,
      ['-e', "import('./src/render/timeline.ts').then(m=>console.log(JSON.stringify(m.CUES)))"],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    expect(JSON.parse(out)).toEqual(CUES);
  });
});
