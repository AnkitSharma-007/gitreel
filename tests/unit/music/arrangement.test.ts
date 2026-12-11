import { describe, expect, it } from 'vitest';

import { chordPlan, sections, songCues, STEP } from '../../../scripts/music/arrangement.ts';
import { cueSheet } from '../../../scripts/music/cue-sheet.ts';
import { checkOnset, onsetCurve } from '../../../scripts/music/onset.ts';
import { MOTIFS, STYLE_COUNT, styleFor } from '../../../scripts/music/theory.ts';
import { BAR, CUES, DURATION, LOW_ACTIVITY_CUES } from '../../../src/render/timeline.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('structure follows the timeline cues', () => {
  it('full track sections match CUES', () => {
    expect(sections('full').map((s) => [s.kind, s.start, s.end])).toEqual([
      ['intro', 0, CUES.drop],
      ['drop', CUES.drop, CUES.groove],
      ['groove', CUES.groove, CUES.build],
      ['build', CUES.build, CUES.hit],
      ['peak', CUES.hit, CUES.outro],
      ['outro', CUES.outro, CUES.end],
    ]);
  });

  it('low-activity edit: drop at 3 s, one-bar build into the hit at 9 s, outro to 16 s', () => {
    expect(sections('low-activity').map((s) => [s.kind, s.start, s.end])).toEqual([
      ['intro', 0, LOW_ACTIVITY_CUES.drop],
      ['drop', LOW_ACTIVITY_CUES.drop, LOW_ACTIVITY_CUES.hit - BAR],
      ['build', LOW_ACTIVITY_CUES.hit - BAR, LOW_ACTIVITY_CUES.hit],
      ['peak', LOW_ACTIVITY_CUES.hit, LOW_ACTIVITY_CUES.outro],
      ['outro', LOW_ACTIVITY_CUES.outro, LOW_ACTIVITY_CUES.end],
    ]);
  });

  it('a 16th note is a whole number of samples at 48 kHz', () => {
    expect(STEP * 48_000).toBe(6000);
  });

  it('songCues exposes the variant cue times', () => {
    expect(songCues('full')).toMatchObject({ drop: 3, hit: 21, outro: 25, end: 28, arp: 13 });
    expect(songCues('low-activity')).toMatchObject({ drop: 3, hit: 9, outro: 13, end: 16 });
    expect(songCues('low-activity').arp).toBeUndefined();
  });
});

describe('harmony', () => {
  const seeds = Array.from({ length: STYLE_COUNT * 3 }, (_, i) => i + 1);

  it.each(seeds)('seed %i: chord plans cover each variant exactly', (seed) => {
    for (const v of ['full', 'low-activity'] as const) {
      const plan = chordPlan(styleFor(seed), v);
      expect(plan[0]?.start).toBe(0);
      expect(plan[plan.length - 1]?.end).toBe(DURATION[v]);
      for (let i = 1; i < plan.length; i++) expect(plan[i]?.start).toBe(plan[i - 1]?.end);
    }
  });

  it('the 16 s edit has its own progression in every curated style', () => {
    for (let seed = 1; seed <= STYLE_COUNT; seed++) {
      const s = styleFor(seed);
      expect(s.low.drop).not.toEqual(s.full.drop);
      expect(s.key).toMatch(/minor/);
    }
  });

  it('curated seeds 1–3 are three different styles; seeds stay valid beyond', () => {
    const names = [1, 2, 3].map((s) => styleFor(s).name);
    expect(new Set(names).size).toBe(3);
    expect(styleFor(4).name).toContain('#4');
  });

  it('lead motifs use only minor-pentatonic tones plus the 9th', () => {
    const safe = new Set([0, 2, 3, 5, 7, 10]);
    for (const m of Object.values(MOTIFS)) {
      for (const [, off] of m) expect(safe.has(((off % 12) + 12) % 12)).toBe(true);
      const last = m[m.length - 1] as readonly [number, number, number];
      expect(last[0] + last[2]).toBeLessThanOrEqual(8); // fits the 2-bar peak
    }
  });
});

describe('onset detection', () => {
  it('finds a click within a hop of its true position', () => {
    const n = 48_000 * 2;
    const l = new Float32Array(n);
    for (let i = 0; i < n; i++) l[i] = 0.001 * Math.sin(i * 0.01);
    const at = 1.2345;
    const i0 = Math.round(at * 48_000);
    for (let i = 0; i < 2000; i++) l[i0 + i] = 0.8 * Math.exp(-i / 300) * Math.sin(i * 0.7);
    const o = checkOnset(onsetCurve([l], 48_000), at);
    expect(o.ok).toBe(true);
    expect(Math.abs(o.errorMs)).toBeLessThanOrEqual(3);
  });

  it('fails when the transient is too far from the cue', () => {
    const l = new Float32Array(48_000 * 2);
    for (let i = 0; i < 2000; i++) l[48_000 + 2400 + i] = 0.8 * Math.exp(-i / 300);
    expect(checkOnset(onsetCurve([l], 48_000), 1.0).ok).toBe(false);
  });
});

describe('cue sheet', () => {
  it('design/music/cue-sheet.md is up to date (regenerate: pnpm music:cues)', () => {
    const file = fileURLToPath(new URL('../../../design/music/cue-sheet.md', import.meta.url));
    expect(readFileSync(file, 'utf8')).toBe(cueSheet(1));
  });
});
