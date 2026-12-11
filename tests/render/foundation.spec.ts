/**
 * P08 acceptance in a real browser (Google Chrome): the Tier C worker ≡ main thread.
 */
import { expect, test } from '@playwright/test';

import { openScenes } from './harness';

test.describe.configure({ mode: 'serial' });

test('worker (OffscreenCanvas + self.fonts) matches the main thread', async ({ page }) => {
  test.setTimeout(120_000);
  for (const q of [
    {
      fixture: 'fixture-polyglot',
      ratio: '9:16' as const,
      tone: 'clean' as const,
      times: [0.4, 2.5, 8.8, 15.25, 27],
    },
    { fixture: 'fixture-stress', ratio: '16:9' as const, tone: 'roast' as const, times: [1.5, 20] },
    { fixture: 'fixture-zero', ratio: '9:16' as const, tone: 'clean' as const, times: [5, 15] },
  ]) {
    await openScenes(page, {
      fixture: q.fixture,
      ratio: q.ratio,
      tone: q.tone,
      placeholders: true,
    });
    expect((await page.evaluate(() => window.__gitreel!.state())).fontsReady).toBe(true);
    for (const t of q.times) {
      const r = await page.evaluate((time) => window.__gitreel!.compareWorker(time), t);
      expect(r.workerFontsReady, 'fonts loaded in the worker').toBe(true);
      expect(r.ssim, `${q.fixture} t=${t}: ${r.diff} px differ`).toBeGreaterThanOrEqual(0.999);
    }
  }
});
