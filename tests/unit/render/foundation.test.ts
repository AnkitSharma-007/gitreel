import { describe, expect, it } from 'vitest';

import { COLORS } from '@/config/tokens';
import { contrastRatio } from '@/core/compute';
import { ARCHETYPE_IDS } from '@/core/types';
import * as E from '@/render/easing';
import { layoutSpec, safeRect } from '@/render/layout';
import { createPalette, over, textOn } from '@/render/palette';
import { counterValue } from '@/render/primitives/numbers';

describe('layout', () => {
  it('portrait 1080×1920 with the Instagram safe zone', () => {
    const s = layoutSpec('9:16');
    expect(s).toMatchObject({ w: 1080, h: 1920, u: 8, orientation: 'portrait' });
    expect(safeRect(s)).toEqual({ x: 64, y: 250, w: 952, h: 1920 - 250 - 340 });
  });
});

describe('palette', () => {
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
});

describe('counter', () => {
  it('counterValue follows easeOutQuart and lands exactly', () => {
    expect(counterValue(1000, 0)).toBe(0);
    expect(counterValue(1000, 1)).toBe(1000);
    expect(counterValue(1000, 0.5)).toBe(Math.round(1000 * E.easeOutQuart(0.5)));
  });
});
