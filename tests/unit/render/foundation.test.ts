import { describe, expect, it } from 'vitest';

import { COLORS } from '@/config/tokens';
import { contrastRatio } from '@/core/compute';
import { ARCHETYPE_IDS } from '@/core/types';
import { createNoiseTexture, cssFont, FONT_FACES, FONT_FAMILIES } from '@/render/assets';
import * as E from '@/render/easing';
import {
  fitTransform,
  grid,
  inset,
  layoutSpec,
  outputSize,
  rectInside,
  safeRect,
  snap,
  split,
} from '@/render/layout';
import {
  ARCHETYPE_DUOTONES,
  createPalette,
  HEAT_SCALE,
  mixHex,
  over,
  textOn,
  withAlpha,
} from '@/render/palette';
import { counterValue, odometer } from '@/render/primitives/numbers';
import { createPrng, hash2, mixSeed, seedFor } from '@/render/prng';
import { SCENES } from '@/render/timeline';
import { existsSync } from 'node:fs';

describe('layout', () => {
  it('portrait 1080×1920 with the Instagram safe zone', () => {
    const s = layoutSpec('9:16');
    expect(s).toMatchObject({ w: 1080, h: 1920, u: 8, orientation: 'portrait' });
    expect(safeRect(s)).toEqual({ x: 64, y: 250, w: 952, h: 1920 - 250 - 340 });
  });

  it('landscape 1920×1080 with a 64 px inset', () => {
    const s = layoutSpec('16:9');
    expect(s).toMatchObject({ w: 1920, h: 1080, u: 8, orientation: 'landscape' });
    expect(safeRect(s)).toEqual({ x: 64, y: 64, w: 1792, h: 952 });
  });

  it('grid helpers', () => {
    const s = layoutSpec('9:16');
    expect(grid(s, 3)).toBe(24);
    expect(snap(s, 21)).toBe(24);
    expect(inset({ x: 0, y: 0, w: 100, h: 50 }, 10)).toEqual({ x: 10, y: 10, w: 80, h: 30 });
    expect(inset({ x: 0, y: 0, w: 10, h: 10 }, 20)).toMatchObject({ w: 0, h: 0 });
    expect(inset({ x: 0, y: 0, w: 100, h: 100 }, { top: 1, right: 2, bottom: 3, left: 4 })).toEqual(
      { x: 4, y: 1, w: 94, h: 96 },
    );
  });

  it('split distributes by weight with gaps', () => {
    const rows = split({ x: 0, y: 0, w: 100, h: 110 }, 'rows', [1, 1], 10);
    expect(rows).toEqual([
      { x: 0, y: 0, w: 100, h: 50 },
      { x: 0, y: 60, w: 100, h: 50 },
    ]);
    const cols = split({ x: 10, y: 0, w: 100, h: 10 }, 'columns', [45, 55]);
    expect(cols[0]!.w).toBeCloseTo(45);
    expect(cols[1]!.x).toBeCloseTo(55);
  });

  it('outputSize is even and keeps the ratio', () => {
    expect(outputSize('9:16', 1920)).toEqual({ w: 1080, h: 1920 });
    expect(outputSize('16:9', 1280)).toEqual({ w: 1280, h: 720 });
    expect(outputSize('9:16', 853)).toEqual({ w: 480, h: 854 });
  });

  it('fitTransform contains and centers', () => {
    const s = layoutSpec('9:16');
    expect(fitTransform(s, 540, 960)).toEqual({ scale: 0.5, dx: 0, dy: 0 });
    const t = fitTransform(s, 1080, 1080);
    expect(t.scale).toBeCloseTo(1080 / 1920);
    expect(t.dx).toBeGreaterThan(0);
    expect(t.dy).toBe(0);
  });

  it('rectInside', () => {
    const outer = { x: 0, y: 0, w: 10, h: 10 };
    expect(rectInside({ x: 0, y: 0, w: 10, h: 10 }, outer)).toBe(true);
    expect(rectInside({ x: -1, y: 0, w: 5, h: 5 }, outer)).toBe(false);
  });
});

describe('palette', () => {
  it('uses the brand tokens and swaps accents per tone', () => {
    const clean = createPalette('clean', 'polyglot');
    const roast = createPalette('roast', 'polyglot');
    expect(clean).toMatchObject({
      primary: COLORS.ultraviolet,
      secondary: COLORS.cyan,
      ink950: COLORS['ink-950'],
    });
    expect(roast).toMatchObject({ primary: COLORS.magenta, secondary: COLORS.ember });
    expect(clean.scenes.opener).toEqual([COLORS.ultraviolet, COLORS.cyan]);
    expect(roast.scenes.opener).toEqual([COLORS.magenta, COLORS.ember]);
    expect(clean.archetype).toEqual(ARCHETYPE_DUOTONES.polyglot);
  });

  it('has a gradient for every scene id and a duotone for every archetype', () => {
    const p = createPalette('clean', 'reviewer');
    const ids = new Set([...SCENES.full, ...SCENES['low-activity']].map((s) => s.id));
    for (const id of ids) expect(p.scenes[id]).toHaveLength(2);
    for (const a of ARCHETYPE_IDS) expect(ARCHETYPE_DUOTONES[a]).toHaveLength(2);
  });

  it('heat scale: 5 steps from ink to volt, increasing luminance, not GitHub green', () => {
    expect(HEAT_SCALE).toHaveLength(5);
    expect(HEAT_SCALE[0]).toBe(COLORS['ink-700']);
    expect(HEAT_SCALE[4]).toBe(COLORS.volt);
    for (let i = 1; i < 5; i++) {
      expect(contrastRatio(HEAT_SCALE[i]!, '#000000')).toBeGreaterThan(
        contrastRatio(HEAT_SCALE[i - 1]!, '#000000'),
      );
    }
    expect(HEAT_SCALE).not.toContain('#39D353');
  });

  it('body text ≥ 4.5:1 on the raised and base backgrounds', () => {
    for (const bg of [COLORS['ink-950'], COLORS['ink-900']]) {
      expect(contrastRatio(COLORS.paper, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(over(COLORS.paper, 0.64, bg), bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('display text (≥ 48 px) ≥ 3:1 on every palette color via textOn', () => {
    for (const tone of ['clean', 'roast'] as const) {
      for (const a of ARCHETYPE_IDS) {
        const p = createPalette(tone, a);
        const colors = [
          p.primary,
          p.secondary,
          p.volt,
          p.ink700,
          ...p.heat,
          ...p.archetype,
          ...Object.values(p.scenes).flat(),
        ];
        for (const c of colors)
          expect(contrastRatio(textOn(c), c), `${tone}/${a} on ${c}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('color helpers', () => {
    expect(mixHex('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(withAlpha('#FF0000', 0.5)).toBe('rgba(255,0,0,0.5)');
    expect(withAlpha('#FF0000', 2)).toBe('rgba(255,0,0,1)');
    expect(() => mixHex('red', '#000000', 0)).toThrow(RangeError);
    expect(textOn(COLORS.volt)).toBe(COLORS['ink-950']);
    expect(textOn(COLORS['ink-950'])).toBe(COLORS.paper);
  });
});

describe('easing', () => {
  const eases = [
    E.linear,
    E.easeInQuad,
    E.easeOutQuad,
    E.easeInOutQuad,
    E.easeOutCubic,
    E.easeInOutCubic,
    E.easeOutQuart,
    E.easeOutExpo,
    E.easeInExpo,
    E.smoothstep,
  ];
  it('every ease maps 0→0 and 1→1 and clamps', () => {
    for (const e of eases) {
      expect(e(0)).toBeCloseTo(0, 6);
      expect(e(1)).toBeCloseTo(1, 6);
      expect(e(-1)).toBeCloseTo(0, 6);
      expect(e(2)).toBeCloseTo(1, 6);
    }
    expect(E.easeOutBack(0)).toBeCloseTo(0);
    expect(E.easeOutBack(1)).toBeCloseTo(1);
    expect(
      Math.max(...Array.from({ length: 50 }, (_, i) => E.easeOutBack(i / 49))),
    ).toBeGreaterThan(1);
  });

  it('tween, stagger, envelope, remap', () => {
    expect(E.tween(1, 1, 2)).toBe(0);
    expect(E.tween(2, 1, 2)).toBe(0.5);
    expect(E.tween(5, 1, 0)).toBe(1);
    expect(E.tween(0, 1, 0)).toBe(0);
    expect(E.stagger(1.5, 1, 1, 1, 0.5)).toBe(0);
    expect(E.envelope(0, 0.5, 2)).toBe(0);
    expect(E.envelope(1.5, 0.5, 2)).toBe(1);
    expect(E.envelope(3, 0.5, 2)).toBe(0);
    expect(E.remap(0, 10, 100, 200, 5)).toBe(150);
    expect(E.invLerp(1, 1, 2)).toBe(1);
    expect(E.invLerp(1, 1, 0)).toBe(0);
  });
});

describe('prng & noise', () => {
  it('is deterministic per seed and differs across seeds', () => {
    const a = createPrng(42);
    const b = createPrng(42);
    const xs = Array.from({ length: 100 }, () => a.next());
    expect(Array.from({ length: 100 }, () => b.next())).toEqual(xs);
    expect(createPrng(43).next()).not.toBe(xs[0]);
    for (const x of xs) expect(x).toBeGreaterThanOrEqual(0);
    for (const x of xs) expect(x).toBeLessThan(1);
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(mean).toBeGreaterThan(0.35);
    expect(mean).toBeLessThan(0.65);
  });

  it('helpers', () => {
    const p = createPrng(7);
    expect(p.int(5)).toBeLessThan(5);
    const r = p.range(10, 20);
    expect(r).toBeGreaterThanOrEqual(10);
    expect(r).toBeLessThan(20);
    expect(p.pick([])).toBeUndefined();
    expect(['a', 'b']).toContain(p.pick(['a', 'b']));
    expect(Number.isFinite(p.gauss())).toBe(true);
    expect(seedFor('Torvalds')).toBe(seedFor('torvalds'));
    expect(seedFor('a', 'x')).not.toBe(seedFor('a'));
    expect(mixSeed(1, 2)).toBe(mixSeed(1, 2));
    expect(hash2(1, 2, 3)).toBe(hash2(1, 2, 3));
    expect(hash2(1, 2, 3)).not.toBe(hash2(2, 1, 3));
  });

  it('noise tile is seeded and gray', () => {
    const a = createNoiseTexture(9, 16);
    expect(a.data).toHaveLength(16 * 16 * 4);
    expect(createNoiseTexture(9, 16).data).toEqual(a.data);
    expect(createNoiseTexture(10, 16).data).not.toEqual(a.data);
    for (let i = 0; i < a.data.length; i += 4) {
      expect(a.data[i]).toBe(a.data[i + 1]);
      expect(a.data[i + 3]).toBe(255);
    }
  });
});

describe('fonts', () => {
  it('every face file exists in public/fonts and maps to a canvas family', () => {
    for (const f of FONT_FACES) {
      expect(existsSync(`public/fonts/${f.file}`), f.file).toBe(true);
      expect(f.family).toBe(FONT_FAMILIES[f.role]);
    }
    expect(cssFont('display', 88.123, '800')).toBe(
      '800 88.12px "GitReel Display", ui-sans-serif, system-ui, sans-serif',
    );
  });
});

describe('counter', () => {
  it('counterValue follows easeOutQuart and lands exactly', () => {
    expect(counterValue(1000, 0)).toBe(0);
    expect(counterValue(1000, 1)).toBe(1000);
    expect(counterValue(1000, 0.5)).toBe(Math.round(1000 * E.easeOutQuart(0.5)));
  });

  it('odometer rolls the units continuously and carries higher columns', () => {
    expect(odometer(0, 3)).toEqual([
      { digit: 0, roll: 0, hidden: true },
      { digit: 0, roll: 0, hidden: true },
      { digit: 0, roll: 0, hidden: false },
    ]);
    const mid = odometer(19.5, 3);
    expect(mid[2]).toMatchObject({ digit: 9 });
    expect(mid[2]!.roll).toBeCloseTo(0.5);
    expect(mid[1]).toMatchObject({ digit: 1, hidden: false });
    expect(mid[1]!.roll).toBeCloseTo(0.5);
    expect(odometer(15, 3)[1]!.roll).toBe(0);
    expect(odometer(1234567, 7).map((c) => c.digit)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
