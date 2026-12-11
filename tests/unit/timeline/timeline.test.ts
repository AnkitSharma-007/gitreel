import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  CUES,
  DURATION,
  FPS,
  frameCount,
  frameTime,
  isOnBeat,
  locate,
  SCENES,
  type TimelineVariant,
} from '@/render/timeline';

const VARIANTS: TimelineVariant[] = ['full', 'low-activity'];

describe('timeline constants', () => {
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
});

describe('locate', () => {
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
