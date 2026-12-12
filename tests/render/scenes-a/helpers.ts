/**
 * P13 browser helpers. Golden frames for scenes 1–4 are stored at **1/8** size
 * (135×240 / 240×135): the film grain defeats PNG compression, so 96 goldens would add
 * ≈ 67 MB at P08's half size and 23 MB at quarter size; at 1/8 they take 6.4 MB. They
 * still catch layout, colour and timing changes: the same frame compares at SSIM 1.000,
 * a 3-frame shift drops to 0.73–0.96 (threshold 0.99).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

import { GOLDEN_DIR, saveGoldenFailure, UPDATE_GOLDEN } from '../harness';

export const P13_SCALE = 0.125;
export const P13_SSIM = 0.99;

export async function expectGoldenP13(page: Page, name: string, t: number): Promise<void> {
  const file = path.join(GOLDEN_DIR, 'p13', `${name}.png`);
  if (UPDATE_GOLDEN) {
    const cap = await page.evaluate(([time, scale]) => window.__gitreel!.capture(time, scale), [
      t,
      P13_SCALE,
    ] as const);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(cap.png, 'base64'));
    return;
  }
  expect(existsSync(file), `missing golden p13/${name}.png: run pnpm golden:update`).toBe(true);
  const png = readFileSync(file).toString('base64');
  const r = await page.evaluate(
    ([b64, time, scale]) => window.__gitreel!.compareGolden(b64, time, scale),
    [png, t, P13_SCALE] as const,
  );
  if (r.ssim < P13_SSIM) await saveGoldenFailure(page, file, t, P13_SCALE);
  expect(r.ssim, `${name}: SSIM ${r.ssim.toFixed(5)} (${r.diff} px differ)`).toBeGreaterThanOrEqual(
    P13_SSIM,
  );
}
