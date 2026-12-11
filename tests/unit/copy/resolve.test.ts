import { describe, expect, it } from 'vitest';

import { enumerateCopy, resolveCopy, sceneCopy } from '@/core/copy';
import { ARCHETYPE_IDS, type Tone } from '@/core/types';

import { adversarial, clone, fixtureCases, fixtureStats, LONG_HOST, optsFor } from './helpers';

const TONES: Tone[] = ['clean', 'roast'];
const cases = fixtureCases();

describe('resolveCopy over every fixture', () => {
  it('covers enough fixtures (both computations of each User fixture)', () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
  });

  it('fits worst-case lengths (39-char login, 255-char name, 7-digit numbers, long host)', () => {
    for (const c of cases.filter((x) => x.when === 'complete')) {
      for (const id of ARCHETYPE_IDS) {
        const s = adversarial(c.stats);
        s.archetype.id = id;
        s.archetype.runnerUp = id === 'commit-cannon' ? 'weekend-warrior' : 'commit-cannon';
        for (const tone of TONES) {
          expect(() => enumerateCopy(s, tone, optsFor(s, { siteHost: LONG_HOST }))).not.toThrow();
        }
      }
    }
  });
});

describe('determinism and variants', () => {
  it('same input → same output', () => {
    for (const c of cases) {
      for (const tone of TONES) {
        expect(resolveCopy(c.stats, tone, optsFor(c.stats))).toEqual(
          resolveCopy(clone(c.stats), tone, optsFor(c.stats)),
        );
      }
    }
  });

  it('Clean and Roast differ for normal users', () => {
    const s = fixtureStats('fixture-heavy');
    const clean = sceneCopy(resolveCopy(s, 'clean', optsFor(s)), 'streak')!;
    const roast = sceneCopy(resolveCopy(s, 'roast', optsFor(s)), 'streak')!;
    expect(roast.tone).toBe('roast');
    expect(roast.slots.roastLine).not.toBe(clean.slots.roastLine);
    expect(roast.slots.counterLabel).toBe(clean.slots.counterLabel);
  });
});
