import { describe, expect, it } from 'vitest';

import { withYear } from '@/config/year';
import {
  aNumber,
  ARCHETYPES,
  buildCaption,
  indefinite,
  CAPTION_MAX_LENGTH,
  copyYearLabel,
  formatCountdown,
  formatPercent,
  hashtag,
  PRIVATE_CONTRIBUTIONS,
  siteHostFromUrl,
  textLength,
  UI,
  whyThisBadge,
  withArticle,
} from '@/core/copy';
import { ARCHETYPE_IDS, type Tone } from '@/core/types';

import { adversarial, clone, fixtureCases, fixtureStats, LONG_HOST, optsFor } from './helpers';

const TONES: Tone[] = ['clean', 'roast'];

describe('buildCaption', () => {
  it.each(fixtureCases().flatMap((c) => TONES.map((t) => [c.login, c.when, t, c.stats] as const)))(
    '%s (%s, %s): ≤ 280 chars with link and hashtag',
    (_l, _w, tone, stats) => {
      for (const siteHost of ['gitreel.vercel.app', LONG_HOST]) {
        const caption = buildCaption({ ...optsFor(stats, { siteHost }), stats, tone });
        expect(textLength(caption)).toBeLessThanOrEqual(CAPTION_MAX_LENGTH);
        expect(caption).toContain(`${siteHost}/${stats.profile.login}`);
        expect(caption).toContain(`#GitReel${stats.year}`);
        expect(caption).toContain(String(stats.year));
      }
    },
  );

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

  it('is tone-aware, but always warm for low activity', () => {
    const s = fixtureStats('fixture-heavy');
    expect(buildCaption({ ...optsFor(s), stats: s, tone: 'roast' })).not.toBe(
      buildCaption({ ...optsFor(s), stats: s, tone: 'clean' }),
    );
    const z = fixtureStats('fixture-zero');
    expect(buildCaption({ ...optsFor(z), stats: z, tone: 'roast' })).toBe(
      buildCaption({ ...optsFor(z), stats: z, tone: 'clean' }),
    );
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

describe('archetypes', () => {
  it('all 10 have a distinct name and 3 Clean + 3 Roast blurbs', () => {
    expect(Object.keys(ARCHETYPES).sort()).toEqual([...ARCHETYPE_IDS].sort());
    expect(new Set(Object.values(ARCHETYPES).map((a) => a.name)).size).toBe(10);
    for (const a of Object.values(ARCHETYPES)) {
      expect(a.blurbs.clean).toHaveLength(3);
      expect(a.blurbs.roast).toHaveLength(3);
      expect(new Set(a.blurbs.clean).size).toBe(3);
    }
    // No roasting a blank canvas.
    expect(ARCHETYPES['quiet-builder'].blurbs.roast).toEqual(
      ARCHETYPES['quiet-builder'].blurbs.clean,
    );
  });

  it('"why this badge" explains each archetype with its signals and threshold', () => {
    const expectations: Record<string, RegExp> = {
      'streak-machine': /-day streak\. The badge starts at 30/,
      'weekend-warrior': /on weekends\. The bar is 35%/,
      reviewer: /reviews? vs .* opened\. Reviewing 1\.5×/,
      polyglot: /languages? with a 5%\+ share, and none above 50%/,
      'merge-machine': /merged\. The bar is 50/,
      sprinter: /of your year landed in \w+\. The bar is 30%/,
      marathoner: /Active on \d+% of days \(.+ of .+\)\. The bar is 60%/,
      'commit-cannon': /contributions?\. The bar is 1,500/,
      'steady-shipper': /No single pattern dominated/,
      'quiet-builder': /Fewer than 10 public contributions/,
    };
    const seen = new Set<string>();
    for (const c of fixtureCases()) {
      const why = whyThisBadge(c.stats);
      expect(why, c.login).toMatch(expectations[c.stats.archetype.id]!);
      seen.add(c.stats.archetype.id);
      if (c.stats.archetype.runnerUp) {
        expect(why).toContain(`Runner-up: ${ARCHETYPES[c.stats.archetype.runnerUp].name}.`);
      }
    }
    expect(seen.size).toBe(10);
  });
});

describe('ui strings', () => {
  it('year label helpers match src/config/year.ts yearLabel (incl. leap year)', () => {
    for (const year of [2026, 2027, 2028]) {
      const y = withYear(year);
      const base = clone(fixtureStats('fixture-heavy'));
      const days = y.yearBounds().daysInYear;
      for (let d = 0; d < days; d++) {
        const date = new Date(Date.UTC(year, 0, 1 + d, 12));
        const s = clone(base);
        s.periodEnd = date.toISOString().slice(0, 10);
        s.generatedAt = date.toISOString();
        s.isYearComplete = false;
        expect(copyYearLabel(s, year)).toBe(y.yearLabel(s.periodEnd, date));
      }
      const after = new Date(Date.UTC(year + 1, 0, 1, 12));
      const done = clone(base);
      done.periodEnd = `${year}-12-31`;
      done.isYearComplete = true;
      // config's yearLabel reads a bare date as midnight, so the last day must be passed
      // as its end-of-day timestamp to count as "covers the whole year".
      expect(copyYearLabel(done, year)).toBe(y.yearLabel(`${done.periodEnd}T23:59:59Z`, after));
      expect(copyYearLabel(done, year)).toBe(String(year));
      expect(copyYearLabel({ ...done, periodEnd: `${year}-12-31` }, year, 'de-DE')).toBe(
        String(year),
      );
    }
  });

  it('year status, landing and state strings', () => {
    expect(UI.year.soFar(2026, 'Dec 10')).toBe('2026 so far · through Dec 10');
    expect(UI.year.opensOn(2027)).toBe('2027 opens on Jan 1');
    expect(UI.landing.headline(2026)).toBe('Your 2026, in code.');
    expect(UI.landing.upcoming(2027)).toBe('Your 2027 Wrapped opens Jan 1');
    expect(UI.states.organization.message('github')).toBe(
      '@github is an organization. Wrapped is for people. Try a member’s handle.',
    );
    expect(UI.states.notFound.didYouMean('Octocat')).toBe('Did you mean @Octocat?');
    expect(UI.states.rateLimited.countdown(65)).toBe('Try again in 1:05');
    expect(UI.inAppBrowser.message).toBe('Open in Safari/Chrome for reliable video saving');
    expect(UI.exportSheet.renderingScene(4, 7)).toBe('Rendering scene 4/7');
  });

  it('private-contributions steps follow the Phase 4 wording', () => {
    expect(PRIVATE_CONTRIBUTIONS.steps.join(' → ')).toBe(
      'Open your GitHub profile → Click “Contribution settings” above the contribution graph → Enable “Private contributions”',
    );
    expect(PRIVATE_CONTRIBUTIONS.alt).toContain(
      'Settings → Public profile → Contributions & activity → “Include private contributions on my profile”',
    );
    expect(PRIVATE_CONTRIBUTIONS.refresh).toMatch(/refresh in a few minutes/i);
    expect(UI.states.lowActivity.steps).toBe(PRIVATE_CONTRIBUTIONS.steps);
  });

  it('formatters', () => {
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(9.2)).toBe('0:10');
    expect(formatCountdown(3_661)).toBe('61:01');
    expect(formatCountdown(-5)).toBe('0:00');
    expect(formatCountdown(Number.NaN)).toBe('0:00');
    for (const n of [8, 11, 18, 80, 86, 800, 8_000, 11_000, 18_500, 8_000_000])
      expect(indefinite(n), String(n)).toBe('an');
    for (const n of [1, 7, 10, 12, 19, 110, 180, 1_100, 1_800, 111_000])
      expect(indefinite(n), String(n)).toBe('a');
    expect(aNumber(18, '-day streak', true)).toBe('An 18-day streak');
    expect(aNumber(1_234, '-day run')).toBe('a 1,234-day run');
    expect(formatPercent(0.004)).toBe('<1%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(0.426)).toBe('43%');
    expect(hashtag('Git Reel!', 2026)).toBe('#GitReel2026');
    expect(siteHostFromUrl('https://gitreel.vercel.app/')).toBe('gitreel.vercel.app');
    expect(siteHostFromUrl('http://localhost:3000')).toBe('localhost:3000');
    expect(siteHostFromUrl('not a url/x')).toBe('not a url');
  });
});
