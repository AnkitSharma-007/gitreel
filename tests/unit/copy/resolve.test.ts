import { describe, expect, it } from 'vitest';

import { ARCHETYPE_PRIORITY } from '@/config/archetypes';
import {
  COPY_SCENE_IDS,
  enumerateCopy,
  fnv1a,
  FULL_SCENE_ORDER,
  LOW_ACTIVITY_SCENE_ORDER,
  resolveCopy,
  sceneCopy,
  SLOT_BUDGETS,
  textLength,
  type SceneCopy,
} from '@/core/copy';
import { ARCHETYPE_IDS, type Tone, type WrappedStats } from '@/core/types';
import { SCENES } from '@/render/timeline';

import { adversarial, clone, fixtureCases, fixtureStats, LONG_HOST, optsFor } from './helpers';

const TONES: Tone[] = ['clean', 'roast'];
const cases = fixtureCases();

function slotsOf(copy: SceneCopy[]): [string, string][] {
  return copy.flatMap((c) =>
    Object.entries(c.slots as Record<string, string>).map(
      ([k, v]) => [`${c.sceneId}.${k}`, v] as [string, string],
    ),
  );
}

function expectWithinBudgets(copy: SceneCopy[]) {
  for (const c of copy) {
    const budgets = SLOT_BUDGETS[c.sceneId] as Record<string, number>;
    expect(Object.keys(c.slots).sort()).toEqual(Object.keys(budgets).sort());
    for (const [slot, text] of Object.entries(c.slots as Record<string, string>)) {
      expect(text.trim(), `${c.sceneId}.${slot}`).not.toBe('');
      expect(textLength(text), `${c.sceneId}.${slot}: ${text}`).toBeLessThanOrEqual(budgets[slot]!);
    }
  }
}

describe('contract', () => {
  it('scene ids and orders match src/render/timeline.ts', () => {
    expect(SCENES.full.map((s) => s.id)).toEqual([...FULL_SCENE_ORDER]);
    expect(SCENES['low-activity'].map((s) => s.id)).toEqual([...LOW_ACTIVITY_SCENE_ORDER]);
    const all = new Set([...SCENES.full, ...SCENES['low-activity']].map((s) => s.id));
    expect([...all].sort()).toEqual([...COPY_SCENE_IDS].sort());
    expect(Object.keys(SLOT_BUDGETS).sort()).toEqual([...COPY_SCENE_IDS].sort());
  });

  it('has the slot names the briefs reference', () => {
    expect(SLOT_BUDGETS.opener.kicker).toBeGreaterThan(0);
    expect(SLOT_BUDGETS.opener.caption).toBeGreaterThan(0);
    expect(SLOT_BUDGETS.heatwave.headline).toBeGreaterThan(0);
    expect(SLOT_BUDGETS.streak.roastLine).toBeGreaterThan(0);
  });
});

describe('resolveCopy over every fixture', () => {
  it('covers enough fixtures (both computations of each User fixture)', () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
  });

  it.each(cases.flatMap((c) => TONES.map((tone) => [c.login, c.when, tone, c.stats] as const)))(
    '%s (%s, %s): all slots non-empty and within SLOT_BUDGETS',
    (_login, _when, tone, stats) => {
      const copy = resolveCopy(stats, tone, optsFor(stats));
      const order = stats.flags.lowActivity ? LOW_ACTIVITY_SCENE_ORDER : FULL_SCENE_ORDER;
      expect(copy.map((c) => c.sceneId)).toEqual([...order]);
      expectWithinBudgets(copy);
      // Every variant (not only the chosen one) fits too, with a long preview host.
      expect(() =>
        enumerateCopy(stats, tone, optsFor(stats, { siteHost: LONG_HOST })),
      ).not.toThrow();
    },
  );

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

  it('truncates instead of throwing by default', () => {
    const s = fixtureStats('fixture-heavy');
    const copy = resolveCopy(s, 'clean', {
      year: s.year,
      appName: 'GitReel',
      siteHost: 'x'.repeat(200),
    });
    const finale = sceneCopy(copy, 'finale')!;
    expect(textLength(finale.slots.watermark)).toBe(SLOT_BUDGETS.finale.watermark);
    expect(finale.slots.watermark.endsWith('…')).toBe(true);
    expect(() => resolveCopy(s, 'clean', optsFor(s, { siteHost: 'x'.repeat(200) }))).toThrow(
      RangeError,
    );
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

  it('picks variant fnv1a(login + sceneId + tone) % n', () => {
    const s = fixtureStats('fixture-weekend');
    for (const tone of TONES) {
      const rows = enumerateCopy(s, tone, optsFor(s));
      const copy = resolveCopy(s, tone, optsFor(s));
      for (const r of rows.filter((x) => x.of > 1)) {
        const expected = fnv1a(s.profile.login.toLowerCase() + r.sceneId + tone) % r.of;
        expect(r.chosen, r.key).toBe(r.index === expected);
        if (r.chosen) {
          const scene = copy.find((c) => c.sceneId === r.sceneId)!;
          expect((scene.slots as Record<string, string>)[r.slot]).toBe(r.text);
        }
      }
    }
  });

  it('a different login changes at least some variants across the fixture set', () => {
    let changed = 0;
    for (const c of cases.filter((x) => !x.stats.flags.lowActivity)) {
      const other = clone(c.stats);
      other.profile.login = `${c.stats.profile.login}-alt`;
      for (const tone of TONES) {
        const a = slotsOf(resolveCopy(c.stats, tone, optsFor(c.stats)));
        const b = slotsOf(resolveCopy(other, tone, optsFor(other)));
        a.forEach(([key, text], i) => {
          const otherText = b[i]![1];
          if (text.includes(c.stats.profile.login) || otherText.includes(other.profile.login))
            return;
          expect(b[i]![0]).toBe(key);
          if (text !== otherText) changed++;
        });
      }
    }
    expect(changed).toBeGreaterThan(20);
  });

  it('login case does not change the variants', () => {
    const s = fixtureStats('fixture-heavy');
    const upper = clone(s);
    upper.profile.login = s.profile.login.toUpperCase();
    const strip = (c: SceneCopy[]) =>
      slotsOf(c).filter(([, t]) => !t.toLowerCase().includes(s.profile.login.toLowerCase()));
    expect(strip(resolveCopy(upper, 'roast', optsFor(s)))).toEqual(
      strip(resolveCopy(s, 'roast', optsFor(s))),
    );
  });

  it('Clean and Roast differ for normal users', () => {
    const s = fixtureStats('fixture-heavy');
    const clean = sceneCopy(resolveCopy(s, 'clean', optsFor(s)), 'streak')!;
    const roast = sceneCopy(resolveCopy(s, 'roast', optsFor(s)), 'streak')!;
    expect(roast.tone).toBe('roast');
    expect(roast.slots.roastLine).not.toBe(clean.slots.roastLine);
    expect(roast.slots.counterLabel).toBe(clean.slots.counterLabel);
  });

  it('commentary slots have 3 variants', () => {
    const s = fixtureStats('fixture-heavy');
    const commentary = [
      'opener.caption',
      'heatwave.caption',
      'streak.roastLine',
      'stack.caption',
      'impact.headline',
      'archetype.blurb',
      'finale.signoff',
    ];
    for (const tone of TONES) {
      const rows = enumerateCopy(s, tone, optsFor(s));
      for (const key of commentary)
        expect(
          rows.filter((r) => r.key === key),
          `${tone} ${key}`,
        ).toHaveLength(3);
    }
  });
});

describe('low activity', () => {
  const lows = cases.filter((c) => c.stats.flags.lowActivity);

  it('exists in the fixture set', () => {
    expect(lows.map((c) => c.login)).toEqual(
      expect.arrayContaining(['fixture-zero', 'fixture-quiet']),
    );
  });

  it.each(lows.map((c) => [c.login, c.when, c.stats] as const))(
    '%s (%s): Roast request gets the warm Clean copy',
    (_l, _w, stats) => {
      const roast = resolveCopy(stats, 'roast', optsFor(stats));
      expect(roast).toEqual(resolveCopy(stats, 'clean', optsFor(stats)));
      expect(roast.every((c) => c.tone === 'clean')).toBe(true);
      expect(roast.map((c) => c.sceneId)).toEqual([...LOW_ACTIVITY_SCENE_ORDER]);
      const quiet = sceneCopy(roast, 'quiet')!;
      expect(quiet.slots.step2).toContain('Contribution settings');
      expect(quiet.slots.step3).toContain('Private contributions');
      expect(quiet.slots.alt).toContain('Include private contributions on my profile');
      expect(sceneCopy(roast, 'archetype')!.slots.title).toBe('Quiet Builder');
    },
  );
});

describe('data branches', () => {
  const base = fixtureStats('fixture-steady');
  const opts = optsFor(base);
  const all = (s: WrappedStats, key: string, tone: Tone = 'clean') =>
    enumerateCopy(s, tone, opts)
      .filter((r) => r.key === key)
      .map((r) => r.text);

  it('weekend share: high vs low', () => {
    const hi = clone(base);
    hi.rhythm.weekendShare = 0.42;
    hi.totals.contributions = Math.max(50, hi.totals.contributions);
    expect(all(hi, 'streak.roastLine', 'roast')).toContain(
      '42% weekend commits. Your couch has filed a missing persons report.',
    );
    expect(all(hi, 'streak.roastLine')).toContain(
      '42% of your contributions landed on weekends. Dedication looks good on you.',
    );
    const lo = clone(base);
    lo.rhythm.weekendShare = 0.04;
    lo.streaks.longest.length = 12;
    expect(all(lo, 'streak.roastLine', 'roast').join(' ')).toMatch(/96% weekdays/);
  });

  it('streak: short vs long', () => {
    const short = clone(base);
    short.rhythm.weekendShare = 0.2;
    short.streaks.longest = { length: 1, start: `${base.year}-03-03`, end: `${base.year}-03-03` };
    expect(all(short, 'streak.roastLine', 'roast').join(' ')).toMatch(/1 day\b/);
    expect(all(short, 'streak.counterLabel')).toEqual(['day in a row']);
    expect(all(short, 'streak.range')).toEqual(['Mar 3']);
    const long = clone(base);
    long.rhythm.weekendShare = 0.2;
    long.streaks.longest = { length: 120, start: `${base.year}-03-03`, end: `${base.year}-06-30` };
    expect(all(long, 'streak.roastLine').join(' ')).toMatch(/120 days/);
    expect(all(long, 'streak.range')).toEqual(['Mar 3 – Jun 30']);
  });

  it('languages: polyglot, single, none, config', () => {
    const poly = clone(base);
    poly.languages.top = ['Go', 'Rust', 'Python', 'C'].map((name) => ({
      name,
      color: '#000000',
      share: 0.2,
    }));
    poly.languages.distinctCount = 6;
    expect(all(poly, 'stack.caption').join(' ')).toMatch(/6 languages/);
    expect(all(poly, 'stack.caption')).toContain('From Go to C: 6 languages in all.');

    const single = clone(base);
    single.languages.top = [{ name: 'Rust', color: '#000000', share: 1 }];
    single.languages.distinctCount = 1;
    expect(all(single, 'stack.caption', 'roast')).toContain('100% Rust. Loyal to a fault.');

    const none = clone(base);
    none.languages.top = [];
    none.languages.distinctCount = 0;
    expect(all(none, 'stack.topLanguage')).toEqual(['Language-agnostic']);
    expect(all(none, 'finale.languageValue')).toEqual(['Language-agnostic']);
    expect(all(none, 'stack.caption', 'roast')).toContain('Language: unknown. Mysterious.');

    const yaml = clone(base);
    yaml.languages.top = [
      { name: 'YAML', color: '#000000', share: 0.6 },
      { name: 'Go', color: '#000000', share: 0.4 },
    ];
    yaml.languages.distinctCount = 2;
    expect(all(yaml, 'stack.caption', 'roast')).toContain(
      'Top language: YAML. Is that even programming?',
    );
  });

  it('heat: bursty vs consistent; impact: reviewer vs merger; no top repo / peak data', () => {
    const bursty = clone(base);
    bursty.calendar.peakMonth = { month: 2, total: 400, share: 0.5 };
    expect(all(bursty, 'heatwave.caption')).toContain('50% of your year landed in March.');

    const consistent = clone(base);
    consistent.calendar.peakMonth = { month: 2, total: 40, share: 0.1 };
    consistent.totals.activeDays = 300;
    consistent.totals.elapsedDays = 365;
    expect(all(consistent, 'heatwave.caption').join(' ')).toMatch(/82% of days/);

    const reviewer = clone(base);
    Object.assign(reviewer.totals, { reviews: 300, pullRequests: 10, mergedPullRequests: 8 });
    expect(all(reviewer, 'impact.headline', 'roast')).toContain(
      '300 reviews. Nitpicking is a love language.',
    );

    const merger = clone(base);
    Object.assign(merger.totals, { reviews: 0, pullRequests: 90, mergedPullRequests: 80 });
    expect(all(merger, 'impact.headline')).toContain(
      '80 pull requests merged. That’s real impact.',
    );

    const empty = clone(base);
    empty.topRepo = null;
    empty.calendar.peakDay = null;
    empty.calendar.peakMonth = null;
    empty.streaks.longest = { length: 0, start: null, end: null };
    for (const tone of TONES) expect(() => enumerateCopy(empty, tone, opts)).not.toThrow();
    expect(all(empty, 'impact.repoName')).toEqual(['No public repo this year']);
    expect(all(empty, 'heatwave.peakDay')).toEqual(['No standout day yet']);
    expect(all(empty, 'streak.range')).toEqual(['No streak yet']);
  });

  it('year label: "so far" mid-year, plain year once complete', () => {
    const mid = fixtureStats('fixture-heavy', 'mid');
    expect(sceneCopy(resolveCopy(mid, 'clean', optsFor(mid)), 'opener')!.slots.yearLabel).toBe(
      `${mid.year} so far · through Sep 30`,
    );
    const done = fixtureStats('fixture-heavy');
    expect(sceneCopy(resolveCopy(done, 'clean', optsFor(done)), 'finale')!.slots.yearLabel).toBe(
      String(done.year),
    );
    // A half-year snapshot keeps "so far" after the year ends.
    const half = clone(done);
    half.periodEnd = `${done.year}-06-30`;
    expect(sceneCopy(resolveCopy(half, 'clean', optsFor(half)), 'opener')!.slots.yearLabel).toBe(
      `${done.year} so far · through Jun 30`,
    );
  });

  it('every archetype resolves for both tones', () => {
    for (const id of [...ARCHETYPE_PRIORITY, 'steady-shipper'] as const) {
      const s = clone(base);
      s.archetype.id = id;
      for (const tone of TONES) {
        expect(
          sceneCopy(resolveCopy(s, tone, opts), 'archetype')!.slots.title.length,
        ).toBeGreaterThan(0);
      }
    }
  });
});
