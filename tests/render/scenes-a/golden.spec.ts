/**
 * P13 golden frames: scenes 1–4 × 3 timestamps × {9:16, 16:9} × {Clean, Roast} ×
 * {Tier A, Tier C} = 96 frames (1/8 size, see `helpers.ts`). Machine-specific (font
 * rasterisation, GPU): regenerate on the reference Mac with `pnpm golden:update` after
 * an intended visual change and review the diff.
 */
import { test } from '@playwright/test';

import { openScenes } from '../harness';
import { expectGoldenP13 } from './helpers';

/** Global times: an entrance, the key beat, and the hero (final readable) frame. */
const SCENES: { key: string; times: number[] }[] = [
  { key: '01-opener', times: [0.7, 1.8, 2.58] },
  { key: '02-heatwave', times: [4.6, 7.15, 8.0] },
  { key: '03-streak', times: [10.0, 11.0, 12.0] },
  { key: '04-stack', times: [13.8, 15.0, 16.0] },
];

for (const tier of ['A', 'C'] as const) {
  test.describe(`@golden P13 scenes 1–4 (Tier ${tier})`, () => {
    for (const ratio of ['9:16', '16:9'] as const) {
      for (const tone of ['clean', 'roast'] as const) {
        const r = ratio === '9:16' ? '9x16' : '16x9';
        test(`p13 ${r} ${tone} ${tier}`, async ({ page }) => {
          test.setTimeout(180_000);
          await openScenes(page, { fixture: 'fixture-polyglot', ratio, tone, tier });
          for (const s of SCENES) {
            for (const t of s.times) {
              await expectGoldenP13(page, `${s.key}-${r}-${tone}-${tier}-${t.toFixed(2)}`, t);
            }
          }
        });
      }
    }
  });
}
