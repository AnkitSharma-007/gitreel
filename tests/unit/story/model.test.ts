import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { sceneCopy, UI } from '@/core/copy';
import { featuredCards } from '@/components/landing/featured-data';
import { Hero } from '@/components/landing/Hero';
import { segmentFills } from '@/components/story/ProgressBars';
import {
  a11yText,
  AUDIO_DRIFT_S,
  audioCommand,
  copyAt,
  isStaleForDisplay,
  readAudioPref,
  renderTime,
  STALE_NOTE_AFTER_SECONDS,
  storyCopy,
  writeAudioPref,
  type AudioSnapshot,
} from '@/components/story/story-model';
import { viewportClassOf } from '@/hooks/useCapabilities';
import { cn } from '@/lib/cn';
import { formatDay, hoursBetween } from '@/lib/format';
import { formatTimings, markOnce, PERF_MARKS, storyTimings, type PerfLike } from '@/lib/perf';
import { detectInAppBrowser, detectPlatform, isMobilePlatform } from '@/lib/ua';
import { SCENES } from '@/render/timeline';
import { MemoryStore } from '@/server/cache/memory';
import { wrappedCacheKey } from '@/server/cache/index';
import { fixtureStats } from '../copy/helpers';

describe('reduced motion', () => {
  const hero = () => 1.5;
  it('holds each scene on its hero frame', () => {
    expect(renderTime(0.2, 'full', true, hero)).toBe(1.5);
    expect(renderTime(2.9, 'full', true, hero)).toBe(1.5);
    expect(renderTime(3.0, 'full', true, hero)).toBe(4.5);
    // Inside the transition window (8.6–9.0) it is still Heatwave's hero frame: a cut.
    expect(renderTime(8.8, 'full', true, hero)).toBe(4.5);
    expect(renderTime(28, 'full', true, hero)).toBe(26.5);
  });
  it('is the identity with full motion, and never leaves the scene', () => {
    expect(renderTime(8.8, 'full', false)).toBe(8.8);
    const t = renderTime(1, 'full', true, () => 99);
    expect(t).toBeLessThan(SCENES.full[0]!.end);
  });
});

describe('audio sync', () => {
  const base: AudioSnapshot = {
    wanted: true,
    storyPlaying: true,
    storyTime: 5,
    audioPaused: false,
    audioTime: 5,
    audioDuration: 28,
  };
  it('plays from the story time when wanted and the story plays', () => {
    expect(audioCommand({ ...base, audioPaused: true })).toEqual({ type: 'play', at: 5 });
  });
  it('re-seeks only beyond ±150 ms of drift', () => {
    expect(audioCommand({ ...base, audioTime: 5 + AUDIO_DRIFT_S - 0.01 })).toEqual({ type: 'none' });
    expect(audioCommand({ ...base, audioTime: 5.3 })).toEqual({ type: 'seek', at: 5 });
    expect(audioCommand({ ...base, audioTime: 4.7 })).toEqual({ type: 'seek', at: 5 });
  });
  it('pauses with the story, when unwanted, and past the end', () => {
    expect(audioCommand({ ...base, storyPlaying: false })).toEqual({ type: 'pause' });
    expect(audioCommand({ ...base, wanted: false })).toEqual({ type: 'pause' });
    expect(audioCommand({ ...base, storyTime: 28 })).toEqual({ type: 'pause' });
    expect(audioCommand({ ...base, storyPlaying: false, audioPaused: true })).toEqual({
      type: 'none',
    });
  });
  it('never autoplays: nothing happens until the user wants music', () => {
    expect(audioCommand({ ...base, wanted: false, audioPaused: true })).toEqual({ type: 'none' });
  });
  it('stores the preference safely', () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    };
    expect(readAudioPref(storage)).toBe(false);
    writeAudioPref(storage, true);
    expect(readAudioPref(storage)).toBe(true);
    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceeded');
      },
    };
    expect(readAudioPref(broken)).toBe(false);
    expect(() => writeAudioPref(broken, true)).not.toThrow();
    expect(readAudioPref(null)).toBe(false);
  });
});

describe('a11y mirror and progress', () => {
  it('joins a scene’s copy into one sentence string', () => {
    const stats = fixtureStats('fixture-polyglot');
    const copy = storyCopy(stats, 'clean');
    const slots = sceneCopy(copy, 'finale')!.slots;
    const finale = a11yText(sceneCopy(copy, 'finale'), stats);
    expect(finale).toContain(slots.headline);
    expect(finale).not.toContain(slots.watermark);
    // Labels read with the numbers the scene draws.
    expect(finale).toContain(`${stats.totals.contributions.toLocaleString('en-US')} ${slots.totalLabel}.`);
    expect(finale).toContain(`${stats.streaks.longest.length} ${slots.streakLabel}.`);
    expect(finale).toContain(`${slots.languageLabel}: ${slots.languageValue}.`);
    // Without stats, numeric labels are left out rather than read bare.
    expect(a11yText(sceneCopy(copy, 'finale'))).not.toContain(`${slots.totalLabel}.`);
    expect(a11yText(sceneCopy(copy, 'opener'), stats)).toContain(
      `${stats.totals.contributions.toLocaleString('en-US')} ${sceneCopy(copy, 'opener')!.slots.counterLabel}`,
    );
    expect(a11yText(undefined)).toBe('');
    expect(copyAt(copy, 'full', 1)?.sceneId).toBe('heatwave');
    expect(copyAt(storyCopy(fixtureStats('fixture-zero'), 'clean'), 'low-activity', 1)?.sceneId).toBe(
      'quiet',
    );
  });

  it('fills completed segments, the active one partially, later ones empty', () => {
    expect(segmentFills(0, 'full')).toEqual([0, 0, 0, 0, 0, 0, 0]);
    const mid = segmentFills(4.5, 'full');
    expect(mid[0]).toBe(1);
    expect(mid[1]).toBeCloseTo(0.25, 5);
    expect(mid.slice(2)).toEqual([0, 0, 0, 0, 0]);
    expect(segmentFills(16, 'low-activity')).toEqual([1, 1, 1, 1]);
  });
});

describe('stale note', () => {
  it('appears only when data is older than fresh TTL + ISR window', () => {
    const stats = fixtureStats('fixture-polyglot', 'mid');
    const at = Date.parse(stats.generatedAt);
    expect(isStaleForDisplay(stats, at + 3_600_000)).toBe(false);
    expect(isStaleForDisplay(stats, at + (STALE_NOTE_AFTER_SECONDS + 60) * 1000)).toBe(true);
    const complete = fixtureStats('fixture-polyglot', 'complete');
    expect(isStaleForDisplay(complete, Date.parse(complete.generatedAt) + 9e9)).toBe(false);
    expect(UI.states.stale(formatDay(stats.generatedAt))).toContain('Showing data from Sep 30');
  });
});

describe('lib', () => {
  it('cn joins truthy class names', () => {
    expect(cn('a', false, null, undefined, 0, 'b', '')).toBe('a b');
  });

  it('format helpers', () => {
    expect(formatDay('2026-12-09T10:00:00Z')).toBe('Dec 9');
    expect(hoursBetween('2026-01-01T00:00:00Z', Date.parse('2026-01-01T05:59:00Z'))).toBe(5);
    expect(hoursBetween('nope', 0)).toBe(0);
  });

  it('detects platforms and in-app browsers', () => {
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
    const android =
      'Mozilla/5.0 (Linux; Android 14; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
    expect(detectPlatform(iphone)).toBe('ios');
    expect(detectPlatform(ipad, 5)).toBe('ios');
    expect(detectPlatform(ipad, 0)).toBe('mac');
    expect(detectPlatform(android)).toBe('android');
    expect(detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(detectPlatform('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
    expect(detectPlatform('curl/8')).toBe('other');
    expect(isMobilePlatform('ios')).toBe(true);
    expect(isMobilePlatform('mac')).toBe(false);

    expect(detectInAppBrowser(`${iphone} Instagram 300.0.0`)).toBe('instagram');
    expect(detectInAppBrowser(`${iphone} [FBAN/FBIOS;FBAV/450.0]`)).toBe('facebook');
    expect(detectInAppBrowser(`${iphone} LinkedInApp/9.30`)).toBe('linkedin');
    expect(detectInAppBrowser(`${android} TwitterAndroid`)).toBe('twitter');
    expect(detectInAppBrowser(`${android} musical_ly_2023`)).toBe('tiktok');
    expect(detectInAppBrowser(`${iphone} Snapchat/12.0`)).toBe('snapchat');
    expect(detectInAppBrowser(`${iphone} Line/13.0`)).toBe('line');
    expect(detectInAppBrowser(iphone)).toBeNull();
    expect(detectInAppBrowser(android)).toBeNull();
  });

  it('viewport classes follow the §5.8 breakpoints', () => {
    expect(viewportClassOf(false, false)).toBe('phone');
    expect(viewportClassOf(true, false)).toBe('tablet');
    expect(viewportClassOf(true, true)).toBe('desktop');
  });

  it('perf marks are set once and read back', () => {
    const marks = new Map<string, number>();
    let now = 100;
    const perf: PerfLike = {
      mark: (name: string) => {
        marks.set(name, now);
        return undefined;
      },
      getEntriesByName: (name: string) =>
        marks.has(name) ? ([{ startTime: marks.get(name)! }] as PerformanceEntryList) : [],
    };
    expect(markOnce(PERF_MARKS.mount, perf)).toBe(100);
    now = 900;
    expect(markOnce(PERF_MARKS.mount, perf)).toBe(100);
    expect(markOnce(PERF_MARKS.firstFrame, perf)).toBe(900);
    expect(storyTimings(perf)).toEqual({ mount: 100, ready: null, ttfsf: 900 });
    expect(formatTimings(storyTimings(perf))).toBe('TTFSF 900 ms (mount 100 ms, ready —)');
    expect(markOnce(PERF_MARKS.mount, null)).toBeNull();
  });
});

describe('landing', () => {
  it('featured cards add the archetype only for cached profiles', async () => {
    const store = new MemoryStore();
    const stats = fixtureStats('fixture-polyglot');
    await store.set(wrappedCacheKey(stats.year, 'fixture-polyglot'), { kind: 'stats', stats }, 60);
    const cards = await featuredCards(
      [
        { login: 'FIXTURE-POLYGLOT', blurb: 'cached' },
        { login: 'someone', blurb: 'not cached' },
      ],
      store,
      stats.year,
    );
    expect(cards[0]).toMatchObject({ login: stats.profile.login, archetype: expect.any(String) });
    expect(cards[1]).toEqual({ login: 'someone', blurb: 'not cached', archetype: null });
  });

  it('a failing cache never breaks the landing page', async () => {
    const broken = new MemoryStore();
    broken.get = () => Promise.reject(new Error('down'));
    const cards = await featuredCards([{ login: 'a', blurb: 'b' }], broken, 2000 + 26);
    expect(cards).toEqual([{ login: 'a', blurb: 'b', archetype: null }]);
  });

  it('hero headline follows the year status', () => {
    const y = 2000 + 26;
    const inProgress = renderToString(createElement(Hero, { year: y, status: 'in-progress' }));
    expect(inProgress).toContain(UI.landing.headline(y));
    expect(inProgress).toContain(UI.landing.soFarSuffix);
    const complete = renderToString(createElement(Hero, { year: y, status: 'complete' }));
    expect(complete).not.toContain(UI.landing.soFarSuffix);
    const upcoming = renderToString(createElement(Hero, { year: y, status: 'upcoming' }));
    expect(upcoming).toContain(UI.landing.upcoming(y));
  });
});
