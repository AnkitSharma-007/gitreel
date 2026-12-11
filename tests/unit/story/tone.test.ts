import { describe, expect, it } from 'vitest';
import { storyCopy, toneFromSearch } from '@/components/story/story-model';
import { fixtureStats } from '../copy/helpers';

describe('tone ↔ URL', () => {
  it('reads ?tone=roast, defaults to clean', () => {
    expect(toneFromSearch('?tone=roast')).toBe('roast');
    expect(toneFromSearch('tone=roast&x=1')).toBe('roast');
    expect(toneFromSearch(new URLSearchParams('tone=ROAST'))).toBe('clean');
    expect(toneFromSearch('?tone=clean')).toBe('clean');
    expect(toneFromSearch('')).toBe('clean');
    expect(toneFromSearch(null)).toBe('clean');
  });
});

describe('tone toggle', () => {
  it('keeps Clean copy for low-activity users even when Roast is requested', () => {
    const stats = fixtureStats('fixture-zero');
    expect(storyCopy(stats, 'roast').every((c) => c.tone === 'clean')).toBe(true);
    expect(storyCopy(stats, 'roast').map((c) => c.sceneId)).toEqual([
      'opener',
      'quiet',
      'archetype',
      'finale',
    ]);
  });
});
