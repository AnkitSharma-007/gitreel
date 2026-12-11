/**
 * P13 golden frames: each of scenes 1–4 at its hero (final readable) frame × {9:16,
 * 16:9} × {Clean, Roast} × {Tier A, Tier C} = 32 frames (1/8 size, see `helpers.ts`).
 * Cue timing is covered by the unit cue test. Machine-specific (font rasterisation,
 * GPU): regenerate on the reference Mac with `pnpm golden:update` after an intended
 * visual change and review the diff.
 */
import { test } from '@playwright/test';

import { openScenes } from '../harness';
import { expectGoldenP13 } from './helpers';

/** Global time of each scene's hero frame. */
const SCENES: { key: string; t: number }[] = [
  { key: '01-opener', t: 2.58 },
  { key: '02-heatwave', t: 8.0 },
  { key: '03-streak', t: 12.0 },
  { key: '04-stack', t: 16.0 },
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
            await expectGoldenP13(page, `${s.key}-${r}-${tone}-${tier}-${s.t.toFixed(2)}`, s.t);
          }
        });
      }
    }
  });
}
