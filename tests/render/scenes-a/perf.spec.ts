/**
 * P13 performance (brief acceptance): per scene, at 1080×1920,
 * - Tier A p95 frame ≤ 16 ms in Chrome (GPU-synced with a 1-px `readPixels`);
 * - Tier C p95 frame ≤ 16 ms under a 4× CPU throttle.
 *
 * Tier C is timed as render call + `await createImageBitmap(canvas)` (a snapshot with no
 * CPU readback). A per-frame `getImageData` would make Chrome drop the canvas to
 * software rendering (≈ 125 ms a frame even for the P08 placeholders), measuring the
 * readback rather than the scene. Note the snapshot may resolve before the GPU process
 * finishes rasterising, so the Tier C figure is mostly the (throttled) main-thread
 * cost; the render-call p95 is logged separately. Every frame of each scene window is
 * timed after a warm-up pass.
 */
import { expect, test, type Page } from '@playwright/test';

import { openScenes } from '../harness';

const WINDOWS = [
  { id: 'opener', start: 0, end: 3 },
  { id: 'heatwave', start: 3, end: 9 },
  { id: 'streak', start: 9, end: 13 },
  { id: 'stack', start: 13, end: 17 },
  // P14 (scenes 5–7).
  { id: 'impact', start: 17, end: 21 },
  { id: 'archetype', start: 21, end: 25 },
  { id: 'finale', start: 25, end: 28 },
];

test.describe.configure({ mode: 'serial' });

interface Timing {
  n: number;
  p50: number;
  p95: number;
  max: number;
  cpuP95: number;
  w: number;
  h: number;
}

async function timeWindow(page: Page, start: number, end: number, gpu: boolean): Promise<Timing> {
  return page.evaluate(
    async ([s, e, useGl]) => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="scene-canvas"]')!;
      const gl = useGl ? c.getContext('webgl2') : null;
      const px = new Uint8Array(4);
      const frames: number[] = [];
      for (let f = Math.round(s * 30); f < Math.round(e * 30); f++) frames.push(f / 30);
      const times: number[] = [];
      const cpu: number[] = [];
      for (let pass = 0; pass < 2; pass++) {
        for (const t of frames) {
          const t0 = performance.now();
          const { ms } = window.__gitreel!.renderAt(t);
          if (gl) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          else (await createImageBitmap(c)).close();
          if (pass === 1) {
            times.push(performance.now() - t0);
            cpu.push(ms);
          }
        }
      }
      const q = (arr: number[], p: number) => {
        const sorted = [...arr].sort((a, b) => a - b);
        return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)]!;
      };
      return {
        n: times.length,
        p50: q(times, 0.5),
        p95: q(times, 0.95),
        max: q(times, 1),
        cpuP95: q(cpu, 0.95),
        w: c.width,
        h: c.height,
      };
    },
    [start, end, gpu] as const,
  );
}

const fmt = (r: Timing) =>
  `${r.w}×${r.h} n=${r.n} p50 ${r.p50.toFixed(2)} p95 ${r.p95.toFixed(2)} max ${r.max.toFixed(2)} ms (render call p95 ${r.cpuP95.toFixed(2)})`;

test('Tier A: p95 ≤ 16 ms per scene at 1080×1920', async ({ page }) => {
  test.setTimeout(300_000);
  await openScenes(page, { fixture: 'fixture-heavy', ratio: '9:16', tone: 'roast', tier: 'A' });
  expect((await page.evaluate(() => window.__gitreel!.state())).tier).toBe('A');
  for (const w of WINDOWS) {
    const r = await timeWindow(page, w.start, w.end, true);
    console.log(`Tier A ${w.id}: ${fmt(r)}`);
    expect(r.w * r.h).toBe(1080 * 1920);
    expect(r.p95, `${w.id} p95`).toBeLessThanOrEqual(16);
  }
});

test('Tier C: p95 ≤ 16 ms per scene at 1080×1920 with a 4× CPU throttle', async ({ page }) => {
  test.setTimeout(600_000);
  await openScenes(page, { fixture: 'fixture-heavy', ratio: '9:16', tone: 'roast', tier: 'C' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  try {
    for (const w of WINDOWS) {
      const r = await timeWindow(page, w.start, w.end, false);
      console.log(`Tier C (4× throttle) ${w.id}: ${fmt(r)}`);
      expect(r.w * r.h).toBe(1080 * 1920);
      expect(r.p95, `${w.id} p95`).toBeLessThanOrEqual(16);
    }
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
});
