/**
 * P10: the three-free parts of the GPU layer: transition mapping, LUT grade + PNGs,
 * Lottie asset metadata, skyline layout/camera math and colour helpers.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { TONE_ACCENTS } from '@/config/tokens';
import { alphaOf, luma, rgb, scaleRgb, seedUniform } from '@/render/gpu/color';
import {
  GRADES,
  grade,
  LUT_SIZE,
  lut3d,
  lutStrip,
  lutUrl,
  stripTo3d,
} from '@/render/gpu/lut-grade';
import {
  barHeight,
  jan1Weekday,
  projectPoint,
  skylineLayout,
  skylinePose,
  ZERO_HEIGHT,
} from '@/render/gpu/objects/skyline-layout';
import {
  IMPACT_AFTERGLOW,
  impactAfterglow,
  TRANSITION_INTO,
  TRANSITION_KINDS,
  transitionFor,
  transitionId,
} from '@/render/gpu/transitions';
import {
  badgeAsset,
  iconAsset,
  LOTTIE_FPS,
  lottieFrame,
  lottieMeta,
  stickerAsset,
} from '@/render/lottie/assets';
import { inTransition, SCENES } from '@/render/timeline';
import { ARCHETYPE_IDS } from '@/core/types';

import { decodePngRgb } from '../../../../scripts/gen-luts';
import { fixtureStats } from '../helpers';

describe('transitions', () => {
  it('maps every boundary of both stories to a known kind', () => {
    for (const variant of ['full', 'low-activity'] as const) {
      const wins = SCENES[variant];
      for (let k = 1; k < wins.length; k++) {
        const info = inTransition(wins[k]!.start - 0.2, variant)!;
        expect(info.toId).toBe(wins[k]!.id);
        const spec = transitionFor(info);
        expect(TRANSITION_KINDS).toContain(spec.kind);
        expect(transitionId(spec.kind)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('follows the §5.4 picks: zoom-blur into Heatwave, chroma split into Archetype, wipes', () => {
    expect(TRANSITION_INTO.heatwave.kind).toBe('zoom-blur');
    expect(TRANSITION_INTO.archetype.kind).toBe('chroma-split');
    expect(TRANSITION_INTO.streak.kind).toBe('luma-wipe');
    for (const s of Object.values(TRANSITION_INTO)) {
      const len = Math.hypot(s.dir[0], s.dir[1]);
      expect(len === 0 || Math.abs(len - 1) < 1e-9).toBe(true);
    }
  });

  it('adds a decaying chromatic impact frame only after a chroma split', () => {
    expect(impactAfterglow('archetype', 0)).toBe(1);
    expect(impactAfterglow('archetype', IMPACT_AFTERGLOW / 2)).toBeCloseTo(0.25);
    expect(impactAfterglow('archetype', IMPACT_AFTERGLOW)).toBe(0);
    expect(impactAfterglow('archetype', -1)).toBe(0);
    expect(impactAfterglow('heatwave', 0)).toBe(0);
  });
});

describe('LUT grade', () => {
  it('keeps ink near black and white near white, for both tones', () => {
    for (const tone of ['clean', 'roast'] as const) {
      const [r, g, b] = grade(0, 0, 0, GRADES[tone]);
      expect(Math.max(r, g, b)).toBeLessThan(0.01);
      const w = grade(1, 1, 1, GRADES[tone]);
      expect(Math.min(...w)).toBeGreaterThan(0.99);
    }
  });

  it('is monotonic in luma along the grey ramp', () => {
    for (const tone of ['clean', 'roast'] as const) {
      let prev = -1;
      for (let i = 0; i <= 64; i++) {
        const v = i / 64;
        const l = luma(grade(v, v, v, GRADES[tone]));
        expect(l).toBeGreaterThan(prev);
        prev = l;
      }
    }
  });

  it('cools Clean and warms Roast (mid grey tint)', () => {
    const [cr, , cb] = grade(0.3, 0.3, 0.3, GRADES.clean);
    const [rr, , rb] = grade(0.3, 0.3, 0.3, GRADES.roast);
    expect(cb).toBeGreaterThan(cr);
    expect(rr).toBeGreaterThan(rb);
  });

  it('keeps the tone accents recognisable (small shift)', () => {
    for (const tone of ['clean', 'roast'] as const) {
      for (const hex of Object.values(TONE_ACCENTS[tone])) {
        const c = rgb(hex);
        const g = grade(c[0], c[1], c[2], GRADES[tone]);
        const d = Math.hypot(g[0] - c[0], g[1] - c[1], g[2] - c[2]);
        expect(d, `${tone} ${hex}`).toBeLessThan(0.12);
      }
    }
  });

  it('strip ↔ 3D layout round-trips, and the committed PNGs match the grade math', () => {
    for (const tone of ['clean', 'roast'] as const) {
      const strip = lutStrip(tone);
      expect(strip.length).toBe(LUT_SIZE ** 3 * 3);
      const d3 = stripTo3d(strip, 3);
      expect(lut3d(tone)).toEqual(d3);
      // Texel (r=5, g=7, b=9): x fastest.
      const o3 = ((9 * LUT_SIZE + 7) * LUT_SIZE + 5) * 4;
      const os = (7 * LUT_SIZE * LUT_SIZE + 9 * LUT_SIZE + 5) * 3;
      expect([d3[o3], d3[o3 + 1], d3[o3 + 2], d3[o3 + 3]]).toEqual([
        strip[os],
        strip[os + 1],
        strip[os + 2],
        255,
      ]);
      const png = decodePngRgb(readFileSync(path.join(process.cwd(), 'public', lutUrl(tone))));
      expect([png.w, png.h]).toEqual([LUT_SIZE * LUT_SIZE, LUT_SIZE]);
      expect(Buffer.compare(Buffer.from(png.rgb), Buffer.from(strip))).toBe(0);
    }
  });
});

describe('lottie assets', () => {
  const manifest = JSON.parse(
    readFileSync(path.join(process.cwd(), 'public', 'lottie', 'manifest.json'), 'utf8'),
  ) as {
    fps: number;
    assets: {
      id: string;
      url: string;
      size: number;
      frames: number;
      settle: number;
      loop: [number, number] | null;
    }[];
  };

  it('mirrors manifest.json for every asset', () => {
    expect(manifest.fps).toBe(LOTTIE_FPS);
    for (const a of manifest.assets) {
      expect(lottieMeta(a.id), a.id).toEqual({
        frames: a.frames,
        settle: a.settle,
        loop: a.loop,
        size: a.size,
      });
    }
    expect(lottieMeta('nope')).toBeNull();
  });

  it('builds refs that exist in the manifest', () => {
    const urls = new Map(manifest.assets.map((a) => [a.id, a.url]));
    const refs = [
      ...ARCHETYPE_IDS.flatMap((id) => [badgeAsset(id, 'clean'), badgeAsset(id, 'roast')]),
      ...(['flame', 'star', 'sparkle', 'check'] as const).map((n) => iconAsset(n)),
      ...(['seal', 'flame-burst', 'shipped'] as const).flatMap((n) => [
        stickerAsset(n, 'clean'),
        stickerAsset(n, 'roast'),
      ]),
    ];
    expect(refs).toHaveLength(manifest.assets.length);
    for (const r of refs) expect(urls.get(r.id), r.id).toBe(r.url);
  });

  it('plays once and holds, or loops seamlessly', () => {
    const badge = lottieMeta('polyglot-clean')!;
    expect(lottieFrame(badge, -1)).toBe(0);
    expect(lottieFrame(badge, 1)).toBe(30);
    expect(lottieFrame(badge, 0.5, 0.25)).toBeCloseTo(7.5);
    expect(lottieFrame(badge, 10)).toBe(59);
    const flame = lottieMeta('icon-flame')!;
    expect(lottieFrame(flame, 45 / 30)).toBe(45);
    expect(lottieFrame(flame, 46 / 30)).toBeCloseTo(16);
    expect(lottieFrame(flame, 75 / 30)).toBeCloseTo(45);
    expect(lottieFrame(flame, 76 / 30)).toBeCloseTo(16);
  });
});

describe('skyline layout', () => {
  const stats = fixtureStats('fixture-polyglot');

  for (const arrangement of ['months', 'strip'] as const) {
    it(`lays out one bar per day without overlaps (${arrangement})`, () => {
      const g = skylineLayout({
        counts: stats.calendar.counts,
        levels: stats.calendar.levels,
        year: stats.year,
        arrangement,
      });
      expect(g.days).toHaveLength(stats.calendar.counts.length);
      const cells = new Set(g.days.map((d) => `${d.x},${d.z}`));
      expect(cells.size).toBe(g.days.length);
      expect(g.monthCenters).toHaveLength(12);
      // Centred on the origin.
      expect(Math.abs(g.min[0] + g.max[0])).toBeLessThan(1e-9);
      expect(Math.abs(g.min[2] + g.max[2])).toBeLessThan(1e-9);
      for (const d of g.days) {
        expect(d.weekday).toBe((jan1Weekday(stats.year) + d.index) % 7);
        expect(d.height).toBeGreaterThanOrEqual(ZERO_HEIGHT);
        expect(d.height).toBeLessThanOrEqual(g.maxHeight + 1e-9);
      }
      const peak = g.days[g.peakIndex]!;
      expect(peak.count).toBe(Math.max(...stats.calendar.counts));
      expect(peak.height).toBeCloseTo(g.maxHeight);
    });
  }

  it('handles leap years and empty calendars', () => {
    const leap = skylineLayout({
      counts: new Array(366).fill(0),
      levels: new Array(366).fill(0),
      year: 2028,
      arrangement: 'months',
    });
    expect(leap.days[59]!.month).toBe(1); // Feb 29
    expect(leap.days[60]!.month).toBe(2);
    expect(leap.peakIndex).toBe(-1);
    expect(leap.days.every((d) => d.height === ZERO_HEIGHT)).toBe(true);
    expect(barHeight(0, 10, 6)).toBe(ZERO_HEIGHT);
    expect(barHeight(10, 10, 6)).toBeCloseTo(6);
  });

  it('frames the whole year in the wide shot, and projects the target to the centre', () => {
    for (const [arrangement, aspect] of [
      ['months', 1080 / 1920],
      ['strip', 1920 / 1080],
    ] as const) {
      const g = skylineLayout({
        counts: stats.calendar.counts,
        levels: stats.calendar.levels,
        year: stats.year,
        arrangement,
      });
      const [w, h] = aspect < 1 ? [1080, 1920] : [1920, 1080];
      const wide = skylinePose(g, { month: 0, reveal: 1, aspect });
      const c = projectPoint(wide, wide.target, w, h)!;
      expect(c.x).toBeCloseTo(w / 2, 6);
      expect(c.y).toBeCloseTo(h / 2, 6);
      for (const corner of [
        [g.min[0], 0, g.min[2]],
        [g.max[0], 0, g.max[2]],
        [g.min[0], g.maxHeight, g.max[2]],
        [g.max[0], g.maxHeight, g.min[2]],
      ] as const) {
        const p = projectPoint(wide, corner, w, h)!;
        expect(p, `${arrangement} corner ${corner.join(',')}`).not.toBeNull();
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(w);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(h);
      }
      // Behind the camera → null.
      const behind: [number, number, number] = [
        wide.position[0] * 2 - wide.target[0],
        wide.position[1] * 2 - wide.target[1],
        wide.position[2] * 2 - wide.target[2],
      ];
      expect(projectPoint(wide, behind, w, h)).toBeNull();
      // Close shots focus the requested month.
      const close = skylinePose(g, { month: 4, reveal: 0, aspect });
      const m = projectPoint(close, g.monthCenters[4]!, w, h)!;
      expect(Math.abs(m.x - w / 2)).toBeLessThan(w * 0.1);
    }
  });
});

describe('colour helpers', () => {
  it('parses hex and rgba', () => {
    expect(rgb('#FF0000')).toEqual([1, 0, 0]);
    expect(rgb('#0f0')).toEqual([0, 1, 0]);
    expect(rgb('rgba(245,245,247,.64)')[0]).toBeCloseTo(245 / 255);
    expect(alphaOf('rgba(245,245,247,.64)')).toBeCloseTo(0.64);
    expect(alphaOf('#FFFFFF')).toBe(1);
    expect(() => rgb('red')).toThrow(RangeError);
    expect(scaleRgb([0.5, 0.25, 1], 2)).toEqual([1, 0.5, 2]);
  });

  it('maps seeds to exact float32 values in [0, 1)', () => {
    for (const s of [0, 1, 0xffffffff, 0x12345678, 2 ** 31]) {
      const u = seedUniform(s);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      expect(Math.fround(u)).toBe(u);
    }
    expect(seedUniform(0x12345678)).not.toBe(seedUniform(0x87654321));
  });
});
