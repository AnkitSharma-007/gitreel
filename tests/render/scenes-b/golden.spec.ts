/**
 * P14 golden frames: Impact, Archetype and Finale at their hero frames × {9:16, 16:9} ×
 * {Clean, Roast} × {Tier A, Tier C}, plus the low-activity guide at both ratios
 * (fixture-zero) = 28 frames, stored at 1/8 size like P13's (grain defeats PNG
 * compression). Cue timing is covered by the unit cue test. Machine-specific (font
 * rasterisation, GPU): regenerate on the reference Mac with `pnpm golden:update`
 * after an intended visual change and review the diff.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

import { GOLDEN_DIR, openScenes, saveGoldenFailure, UPDATE_GOLDEN } from '../harness';

const SCALE = 0.125;
const SSIM = 0.99;

async function expectGoldenP14(page: Page, name: string, t: number): Promise<void> {
  const file = path.join(GOLDEN_DIR, 'p14', `${name}.png`);
  if (UPDATE_GOLDEN) {
    const cap = await page.evaluate(([time, scale]) => window.__gitreel!.capture(time, scale), [
      t,
      SCALE,
    ] as const);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(cap.png, 'base64'));
    return;
  }
  expect(existsSync(file), `missing golden p14/${name}.png: run pnpm golden:update`).toBe(true);
  const png = readFileSync(file).toString('base64');
  const r = await page.evaluate(
    ([b64, time, scale]) => window.__gitreel!.compareGolden(b64, time, scale),
    [png, t, SCALE] as const,
  );
  if (r.ssim < SSIM) await saveGoldenFailure(page, file, t, SCALE);
  expect(r.ssim, `${name}: SSIM ${r.ssim.toFixed(5)} (${r.diff} px differ)`).toBeGreaterThanOrEqual(
    SSIM,
  );
}

/** Global time of each scene's hero frame (28 s story). */
const FULL: { key: string; t: number }[] = [
  { key: '05-impact', t: 20.0 },
  { key: '06-archetype', t: 23.5 },
  { key: '07-finale', t: 27.5 },
];

for (const tier of ['A', 'C'] as const) {
  test.describe(`@golden P14 scenes 5–7 + low-activity (Tier ${tier})`, () => {
    for (const ratio of ['9:16', '16:9'] as const) {
      const r = ratio === '9:16' ? '9x16' : '16x9';
      for (const tone of ['clean', 'roast'] as const) {
        test(`p14 ${r} ${tone} ${tier}`, async ({ page }) => {
          test.setTimeout(180_000);
          await openScenes(page, { fixture: 'fixture-polyglot', ratio, tone, tier });
          for (const s of FULL) {
            await expectGoldenP14(page, `${s.key}-${r}-${tone}-${tier}-${s.t.toFixed(2)}`, s.t);
          }
        });
      }
      test(`p14 low-activity ${r} ${tier}`, async ({ page }) => {
        test.setTimeout(120_000);
        await openScenes(page, { fixture: 'fixture-zero', ratio, tone: 'clean', tier });
        await expectGoldenP14(page, `low-activity-${r}-clean-${tier}-8.00`, 8.0);
      });
    }
  });
}
