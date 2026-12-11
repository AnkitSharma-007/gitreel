import { describe, expect, it } from 'vitest';

import { buildCaption, CAPTION_MAX_LENGTH, textLength, withArticle } from '@/core/copy';
import { type Tone } from '@/core/types';

import { adversarial, clone, fixtureStats, optsFor } from './helpers';

const TONES: Tone[] = ['clean', 'roast'];

describe('buildCaption', () => {
  it('matches the §5.6 example shape', () => {
    const s = fixtureStats('fixture-weekend');
    const variants = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const x = clone(s);
      x.profile.login = `user-${i}`;
      variants.add(
        buildCaption({ ...optsFor(x), stats: x, tone: 'clean' }).replace(/user-\d+/, 'octocat'),
      );
    }
    const contributions = s.totals.contributions.toLocaleString('en-US');
    expect([...variants]).toContain(
      `My ${s.year} on GitHub: ${contributions} contributions, a ${s.streaks.longest.length}-day streak, and apparently I’m ${withArticle(s.archetype.id)}. Get yours → gitreel.vercel.app/octocat #GitReel${s.year}`,
    );
    expect(variants.size).toBe(3);
  });

  it('falls back to a short form (still ≤ 280) for huge hosts and numbers', () => {
    const s = adversarial(fixtureStats('fixture-stress'));
    for (const tone of TONES) {
      for (const siteHost of ['h'.repeat(150), 'h'.repeat(400)]) {
        const caption = buildCaption({ ...optsFor(s, { siteHost }), stats: s, tone });
        expect(textLength(caption)).toBeLessThanOrEqual(CAPTION_MAX_LENGTH);
      }
    }
    const zeroStreak = clone(fixtureStats('fixture-heavy'));
    zeroStreak.streaks.longest = { length: 0, start: null, end: null };
    for (const tone of TONES) {
      expect(buildCaption({ ...optsFor(zeroStreak), stats: zeroStreak, tone })).not.toMatch(
        /0-day/,
      );
    }
  });
});
