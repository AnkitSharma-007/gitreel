/**
 * Export ≡ story parity (plan §6 Phase 5, P17): export a 9:16 file on `/dev/export`,
 * decode 3 frames with ffmpeg and compare them with the live compositor's frames on
 * `/dev/scenes` (same fixture, tone, tier and fixed clock). A module harness, not an
 * E2E journey (plan §7.3). Needs Google Chrome (H.264 WebCodecs) and ffmpeg on PATH.
 *
 * Timestamps avoid transition windows (no motion blur in either path):
 * - 5.5 s: Heatwave skyline (bloom, grain, gradients);
 * - 21.0 s: the archetype hit (badge Lottie, chroma split, flash);
 * - 26.5 s: the finale (the poster, type-heavy).
 *
 * Both frames are downscaled the same way (ffmpeg `area`, 1/`SCALE`) before SSIM. At
 * full size the per-pixel film grain, which H.264 smooths away by design, and the
 * 4:2:0 chroma edges dominate the score (≈ 0.83 on a visually identical frame). After
 * the downscale those losses average out, while a one-frame timing error still drops
 * SSIM far below the bound.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

import type {} from '../../app/dev/export/_components/harness';
import type {} from '../../app/dev/scenes/_components/harness';
import { ssim } from '../../app/dev/scenes/_components/pixels';
import { FPS } from '../../src/render/timeline';
import { openScenes } from '../render/harness';

const OUT_DIR = path.join(process.cwd(), 'test-results', 'parity');
const TIMES = [5.5, 21.0, 26.5] as const;
const MIN_SSIM = { A: 0.97, C: 0.98 } as const;
const W = 1080;
const H = 1920;
const SCALE = 8;

test.describe.configure({ mode: 'serial' });

/** Run ffmpeg and return the frame(s) as RGBA at 1/`SCALE` size. */
function ffmpegRgba(input: string, vf: string): Buffer {
  const scale = `scale=${W / SCALE}:${H / SCALE}:flags=area,format=rgba`;
  return execFileSync(
    'ffmpeg',
    ['-v', 'error', '-nostdin', '-i', input, '-vf', vf ? `${vf},${scale}` : scale].concat([
      '-fps_mode',
      'passthrough',
      '-f',
      'rawvideo',
      '-',
    ]),
    { maxBuffer: 64 * 1024 * 1024 },
  );
}

const pixels = (data: Buffer) => ({ width: W / SCALE, height: H / SCALE, data });

for (const tier of ['A', 'C'] as const) {
  test(`Tier ${tier}: exported 9:16 frames match the live compositor (SSIM ≥ ${MIN_SSIM[tier]})`, async ({
    page,
  }) => {
    test.setTimeout(420_000);
    mkdirSync(OUT_DIR, { recursive: true });

    await page.goto('/dev/export?fixture=fixture-polyglot');
    await page.waitForFunction(() => window.__gitreelExport?.ready === true, null, {
      timeout: 60_000,
    });
    const s = await page.evaluate(
      (t) => window.__gitreelExport!.run({ ratio: '9:16', tone: 'clean', audio: false, tier: t }),
      tier,
    );
    expect(s.error, JSON.stringify(s.error)).toBeUndefined();
    expect(s.result!.tier).toBe(tier);
    expect(s.result!.frames).toBe(840);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="download"]'),
    ]);
    const file = path.join(OUT_DIR, `polyglot-9x16-tier-${tier}.mp4`);
    await download.saveAs(file);
    const select = TIMES.map((t) => `eq(n\\,${Math.round(t * FPS)})`).join('+');
    const decoded = ffmpegRgba(file, `select='${select}'`);
    const frameBytes = (W / SCALE) * (H / SCALE) * 4;
    expect(decoded.length).toBe(frameBytes * TIMES.length);

    await openScenes(page, { fixture: 'fixture-polyglot', ratio: '9:16', tone: 'clean', tier });
    expect((await page.evaluate(() => window.__gitreel!.state())).tier).toBe(tier);
    for (const [i, t] of TIMES.entries()) {
      const live = await page.evaluate((time) => window.__gitreel!.capture(time, 1), t);
      expect([live.width, live.height]).toEqual([W, H]);
      // Kept for the CI failure artifact (next to the MP4).
      const livePng = path.join(OUT_DIR, `tier-${tier}-live-${t}s.png`);
      writeFileSync(livePng, Buffer.from(live.png, 'base64'));
      const score = ssim(
        pixels(decoded.subarray(i * frameBytes, (i + 1) * frameBytes)),
        pixels(ffmpegRgba(livePng, '')),
      );
      console.log(`parity tier ${tier} t=${t}: SSIM ${score.toFixed(5)} (1/${SCALE} size)`);
      expect.soft(score, `tier ${tier} t=${t}`).toBeGreaterThanOrEqual(MIN_SSIM[tier]);
    }
  });
}
