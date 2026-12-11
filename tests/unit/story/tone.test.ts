import { afterEach, describe, expect, it, vi } from 'vitest';
import { sceneCopy } from '@/core/copy';
import {
  searchWithTone,
  storyCopy,
  switchTone,
  toneFromSearch,
} from '@/components/story/story-model';
import { buildRenderInput } from '@/render/input';
import { fixtureStats } from '../copy/helpers';

afterEach(() => vi.restoreAllMocks());

describe('tone ↔ URL', () => {
  it('reads ?tone=roast, defaults to clean', () => {
    expect(toneFromSearch('?tone=roast')).toBe('roast');
    expect(toneFromSearch('tone=roast&x=1')).toBe('roast');
    expect(toneFromSearch(new URLSearchParams('tone=ROAST'))).toBe('clean');
    expect(toneFromSearch('?tone=clean')).toBe('clean');
    expect(toneFromSearch('')).toBe('clean');
    expect(toneFromSearch(null)).toBe('clean');
  });

  it('writes tone=roast and drops the param for clean, keeping others', () => {
    expect(searchWithTone('', 'roast')).toBe('?tone=roast');
    expect(searchWithTone('?tier=lite', 'roast')).toBe('?tier=lite&tone=roast');
    expect(searchWithTone('?tone=roast&tier=lite', 'clean')).toBe('?tier=lite');
    expect(searchWithTone('?tone=roast', 'clean')).toBe('');
  });
});

describe('tone toggle', () => {
  it('updates the URL state and the copy without any network request', () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network in the tone toggle')));
    vi.stubGlobal('fetch', fetchSpy);
    const stats = fixtureStats('fixture-polyglot');

    const clean = switchTone(stats, '?tier=C', 'clean');
    const roast = switchTone(stats, clean.search, 'roast');

    expect(clean.search).toBe('?tier=C');
    expect(roast.search).toBe('?tier=C&tone=roast');
    expect(roast.copy.every((c) => c.tone === 'roast')).toBe(true);
    expect(clean.copy.every((c) => c.tone === 'clean')).toBe(true);
    // Commentary changes between tones (Roast overrides commentary slots).
    const cleanStreak = sceneCopy(clean.copy, 'streak')!.slots;
    const roastStreak = sceneCopy(roast.copy, 'streak')!.slots;
    expect(roastStreak.roastLine).not.toBe(cleanStreak.roastLine);
    // A new render input (palette + copy) is built locally as well.
    const input = buildRenderInput(stats, 'roast', '9:16', 'C');
    expect(input.palette.tone).toBe('roast');
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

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

  it('is fast enough to feel instant (< 50 ms for copy + input)', () => {
    const stats = fixtureStats('fixture-stress');
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) {
      switchTone(stats, '', i % 2 ? 'roast' : 'clean');
      buildRenderInput(stats, i % 2 ? 'roast' : 'clean', '9:16', 'C');
    }
    expect((performance.now() - t0) / 10).toBeLessThan(50);
  });
});
