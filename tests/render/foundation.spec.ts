/**
 * P08 acceptance in a real browser (Google Chrome): Tier C determinism, worker ≡ main
 * thread, and scene switching through the 28 s and 16 s stories.
 */
import { expect, test } from '@playwright/test';

import { openScenes } from './harness';

const FULL = ['opener', 'heatwave', 'streak', 'stack', 'impact', 'archetype', 'finale'];
const LOW = ['opener', 'quiet', 'archetype', 'finale'];
const BOUNDARIES = {
  full: [0, 3, 9, 13, 17, 21, 25],
  low: [0, 3, 9, 13],
};

test.describe.configure({ mode: 'serial' });

test('Tier C is pixel-identical across 10 runs', async ({ page }) => {
  test.setTimeout(240_000);
  for (const q of [
    { t: 2.5, ratio: '9:16' as const, tone: 'clean' as const },
    { t: 8.8, ratio: '16:9' as const, tone: 'roast' as const }, // inside a transition
  ]) {
    const hashes = new Set<string>();
    for (let run = 0; run < 10; run++) {
      await openScenes(page, { ...q, fixture: 'fixture-polyglot', placeholders: true });
      const cap = await page.evaluate((t) => window.__gitreel!.capture(t), q.t);
      expect(cap.width * cap.height).toBe(1080 * 1920);
      hashes.add(cap.hash);
    }
    expect([...hashes], JSON.stringify(q)).toHaveLength(1);
  }
});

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

for (const [variant, fixture, order] of [
  ['full', 'fixture-polyglot', FULL],
  ['low', 'fixture-zero', LOW],
] as const) {
  test(`switches scenes at the ${variant} timeline boundaries`, async ({ page }) => {
    await openScenes(page, { fixture, placeholders: true });
    const state = await page.evaluate(() => window.__gitreel!.state());
    expect(state.variant).toBe(variant);
    expect(state.duration).toBe(variant === 'full' ? 28 : 16);
    for (const [i, start] of BOUNDARIES[variant].entries()) {
      const at = await page.evaluate((t) => window.__gitreel!.renderAt(t), start);
      expect(at).toMatchObject({ sceneId: order[i], drawn: [order[i]] });
      if (i > 0) {
        // Last frame before the boundary: inside the 0.4 s crossfade, both scenes draw.
        const before = await page.evaluate((t) => window.__gitreel!.renderAt(t), start - 1 / 30);
        expect(before.sceneId).toBe(order[i - 1]);
        expect(before.drawn).toEqual([order[i - 1], order[i]]);
        const settled = await page.evaluate((t) => window.__gitreel!.renderAt(t), start - 0.5);
        expect(settled.drawn).toEqual([order[i - 1]]);
      }
    }
    const end = await page.evaluate((t) => window.__gitreel!.renderAt(t), state.duration);
    expect(end.sceneId).toBe(order.at(-1));
  });

  test(`plays all ${variant} placeholders through to ${variant === 'full' ? 28 : 16} s`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await openScenes(page, { fixture, placeholders: true });
    await page.evaluate(() => {
      const h = window.__gitreel!;
      (window as unknown as { __done: Promise<void> }).__done = h.ended();
      h.play(4, 0);
    });
    await page.evaluate(() => (window as unknown as { __done: Promise<void> }).__done);
    const { history, state } = await page.evaluate(() => ({
      history: window.__gitreel!.history,
      state: window.__gitreel!.state(),
    }));
    expect(state.t).toBe(state.duration);
    const seen: string[] = [];
    for (const h of history) for (const id of h.drawn) if (!seen.includes(id)) seen.push(id);
    expect(seen).toEqual(order);
    expect(history.length).toBeGreaterThan(20);
  });
}
