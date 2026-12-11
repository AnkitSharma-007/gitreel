/**
 * P10 acceptance in Google Chrome: the Tier A/B GPU compositor on the dev-layers demo
 * (every object, transition and Lottie) — determinism, worker ≡ main thread, frame
 * time, context-loss recovery and the drop to Lite, and resource disposal.
 */
import { expect, test, type Page } from '@playwright/test';

import { collectErrors, expectGpu, gpuInfo, openGpu, type GpuInfo } from './helpers';

test.describe.configure({ mode: 'serial' });

test('Tier A is deterministic: SSIM ≥ 0.999 across 10 runs', async ({ page }) => {
  test.setTimeout(600_000);
  const errors = collectErrors(page);
  for (const q of [
    { ratio: '9:16' as const, tone: 'clean' as const, times: [2.8, 5.5, 21.1] },
    { ratio: '16:9' as const, tone: 'roast' as const, times: [8.8, 26.5] },
  ]) {
    await openGpu(page, q);
    await expectGpu(page, 'A');
    const refs = new Map<number, string>();
    for (const t of q.times) {
      const cap = await page.evaluate((tt) => window.__gitreel!.capture(tt), t);
      expect(cap.width * cap.height).toBe(1080 * 1920);
      refs.set(t, cap.png);
    }
    const hashes = new Map<number, Set<string>>();
    for (let run = 1; run < 10; run++) {
      await openGpu(page, q);
      for (const t of q.times) {
        const r = await page.evaluate(([png, tt]) => window.__gitreel!.compareGolden(png, tt, 1), [
          refs.get(t)!,
          t,
        ] as const);
        expect(r.ssim, `${q.ratio} t=${t} run ${run}: ${r.diff} px differ`).toBeGreaterThanOrEqual(
          0.999,
        );
        (hashes.get(t) ?? hashes.set(t, new Set()).get(t)!).add(r.hashB);
      }
    }
    for (const [t, set] of hashes)
      console.log(`${q.ratio} t=${t}: ${set.size} distinct hash(es) over 9 reloads`);
  }
  expect(errors).toEqual([]);
});

test('worker (OffscreenCanvas WebGL2) matches the main thread: SSIM ≥ 0.999', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  for (const q of [
    {
      ratio: '9:16' as const,
      tone: 'clean' as const,
      times: [1.2, 2.8, 5.5, 8.8, 15, 21.1, 23, 26.5],
    },
    { ratio: '16:9' as const, tone: 'roast' as const, times: [8.2, 12.8, 19, 24.8] },
  ]) {
    await openGpu(page, q);
    await expectGpu(page, 'A');
    for (const t of q.times) {
      const r = await page.evaluate((tt) => window.__gitreel!.compareWorker(tt), t);
      expect(r.workerFontsReady, 'fonts loaded in the worker').toBe(true);
      console.log(`worker ${q.ratio} t=${t}: SSIM ${r.ssim.toFixed(6)}, ${r.diff} px differ`);
      expect(r.ssim, `${q.ratio} t=${t}: ${r.diff} px differ`).toBeGreaterThanOrEqual(0.999);
    }
  }
  expect(errors).toEqual([]);
});

/** Render the live compositor at `t` and fingerprint the canvas in the same task. */
async function liveFrame(page: Page, t: number) {
  return page.evaluate((tt) => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="scene-canvas"]')!;
    window.__gitreel!.renderAt(tt);
    const o = document.createElement('canvas');
    o.width = c.width;
    o.height = c.height;
    const ctx = o.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, o.width, o.height).data;
    let h = 0x811c9dc5;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) {
      sum += d[i]! + d[i + 1]! + d[i + 2]!;
      h = Math.imul(h ^ d[i]!, 0x01000193) ^ d[i + 1]!;
      h = Math.imul(h ^ d[i + 2]!, 0x01000193) >>> 0;
    }
    return { hash: h >>> 0, mean: sum / (d.length * 0.75), w: o.width, h: o.height };
  }, t);
}

async function loseContext(page: Page, restore: boolean) {
  await page.evaluate(async (doRestore) => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="scene-canvas"]')!;
    const gl = c.getContext('webgl2')!;
    const ext =
      (window as unknown as { __loseExt?: WEBGL_lose_context }).__loseExt ??
      gl.getExtension('WEBGL_lose_context')!;
    (window as unknown as { __loseExt?: WEBGL_lose_context }).__loseExt = ext;
    if (!doRestore) {
      const lost = new Promise((r) => c.addEventListener('webglcontextlost', r, { once: true }));
      ext.loseContext();
      await lost;
    } else {
      const restored = new Promise((r) =>
        c.addEventListener('webglcontextrestored', r, { once: true }),
      );
      ext.restoreContext();
      await restored;
    }
  }, restore);
}

test('context-loss drill: recovers on restore, second loss → Lite, no exceptions', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openGpu(page, { ratio: '9:16', tone: 'clean' });
  await expectGpu(page, 'A');
  const t = 5.5;
  const before = await liveFrame(page, t);
  expect(before.mean).toBeGreaterThan(5);

  // First loss: frames are skipped (no throw) while lost.
  await loseContext(page, false);
  let info = (await gpuInfo(page)) as GpuInfo;
  expect(info).toMatchObject({ contextLost: true, contextLosses: 1, tier: 'A' });
  await page.evaluate((tt) => window.__gitreel!.renderAt(tt), t);
  // Restore: the very next frame is the same image as before the loss.
  await loseContext(page, true);
  const after = await liveFrame(page, t);
  info = (await gpuInfo(page)) as GpuInfo;
  expect(info).toMatchObject({ contextLost: false, contextLosses: 1, tier: 'A', sceneErrors: {} });
  console.log(
    `restore: hash ${before.hash} → ${after.hash}, mean ${before.mean.toFixed(3)} → ${after.mean.toFixed(3)}`,
  );
  expect(Math.abs(after.mean - before.mean)).toBeLessThan(0.05);
  expect(after.hash).toBe(before.hash);
  // Another scene after the restore renders too (scene setup re-ran).
  expect((await liveFrame(page, 15)).mean).toBeGreaterThan(2);

  // Second loss: the compositor drops to Lite and keeps going.
  await loseContext(page, false);
  info = (await gpuInfo(page)) as GpuInfo;
  expect(info).toMatchObject({ tier: 'C', contextLosses: 2 });
  expect((await page.evaluate(() => window.__gitreel!.state())).tier).toBe('C');
  await page.evaluate((tt) => window.__gitreel!.renderAt(tt), t);
  await loseContext(page, true);
  const lite = await liveFrame(page, t);
  console.log(`after second loss (Lite via blit): mean ${lite.mean.toFixed(3)}`);
  expect(lite.mean).toBeGreaterThan(5);
  for (const tt of [0.5, 2.8, 12, 27])
    await page.evaluate((x) => window.__gitreel!.renderAt(x), tt);
  expect(errors).toEqual([]);
});

test('dispose() frees every texture, geometry and program', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  for (const ratio of ['9:16', '16:9'] as const) {
    await openGpu(page, { ratio });
    const r = (await page.evaluate(() => window.__gitreel!.disposeProbe(20.8))) as {
      before: GpuInfo;
      after: GpuInfo;
    };
    console.log(
      `dispose ${ratio}: before ${JSON.stringify(r.before.memory)} programs ${r.before.programs} → after ${JSON.stringify(r.after.disposeReport)}`,
    );
    expect(r.before.memory.textures).toBeGreaterThan(0);
    expect(r.before.programs).toBeGreaterThan(0);
    expect(r.after.disposed).toBe(true);
    expect(r.after.disposeReport).toEqual({ geometries: 0, textures: 0, programs: 0 });
  }
  expect(errors).toEqual([]);
});

test('motion blur: 4 samples render, stay deterministic and differ only in transitions', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openGpu(page, { ratio: '9:16' });
  const r = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="scene-canvas"]')!;
    const grab = (t: number, samples: 1 | 4) => {
      window.__gitreel!.renderAt(t, { motionBlurSamples: samples });
      const o = document.createElement('canvas');
      o.width = c.width;
      o.height = c.height;
      const ctx = o.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(c, 0, 0);
      return ctx.getImageData(0, 0, o.width, o.height).data;
    };
    const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      let n = 0;
      for (let i = 0; i < a.length; i += 4)
        if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
      return n;
    };
    const t = 2.8;
    const blurA = grab(t, 4);
    const blurB = grab(t, 4);
    const sharp = grab(t, 1);
    return { repeat: diff(blurA, blurB), vsSharp: diff(blurA, sharp), px: blurA.length / 4 };
  });
  console.log(
    `motion blur @2.8: repeat diff ${r.repeat} px, vs 1 sample ${r.vsSharp} px of ${r.px}`,
  );
  expect(r.repeat).toBe(0);
  expect(r.vsSharp).toBeGreaterThan(r.px * 0.05);
  expect(errors).toEqual([]);
});

test('frame time (Tier A, 1080×1920, GPU synced): p95 ≤ 16 ms', async ({ page }) => {
  test.setTimeout(180_000);
  await openGpu(page, { ratio: '9:16', tone: 'clean' });
  const info = await expectGpu(page, 'A');
  expect(info.output).toEqual({ w: 1080, h: 1920 });
  const stats = await page.evaluate(() => window.__gitreel!.benchmark());
  expect(stats.tier).toBe('A');
  console.log(
    `Tier A demo 1080×1920 (CPU+GPU, readPixels sync): n=${stats.n} p50 ${stats.p50.toFixed(2)} ms, p95 ${stats.p95.toFixed(2)} ms, max ${stats.max.toFixed(2)} ms; targets ≈ ${(info.targetBytes / 1e6).toFixed(1)} MB`,
  );
  expect(stats.p95).toBeLessThanOrEqual(16);
});

test('?bench=1 shows the frame-time result on screen (device check tool)', async ({ page }) => {
  test.setTimeout(120_000);
  await openGpu(page, { ratio: '9:16', bench: true });
  const el = page.getByTestId('bench-result');
  await expect(el).toBeVisible({ timeout: 60_000 });
  await expect(el).toContainText(/bench tier A 1080×1920 n=420\s+p50 [\d.]+ ms {2}p95 [\d.]+ ms/);
});
