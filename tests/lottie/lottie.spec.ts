/**
 * P09 acceptance in a real browser (Google Chrome) with the real
 * `@lottiefiles/dotlottie-web` player:
 *  - every asset loads; its first, middle and last frames render non-blank;
 *    no console errors;
 *  - the 10 badges' final frames are perceptually distinct (pHash distance ≥ 10);
 *  - `design/style-board.html` works from file:// (no server, no network).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { expect, type Page, test } from '@playwright/test';

import { HARNESS_ORIGIN, installHarness } from '../../scripts/lottie/harness';
import { hamming, lumaOverBlack, phash } from '../../scripts/lottie/phash';

interface ManifestAsset {
  id: string;
  url: string;
  kind: string;
  tone: string | null;
  frames: number;
}
const manifest = JSON.parse(
  readFileSync(join(process.cwd(), 'public/lottie/manifest.json'), 'utf8'),
) as {
  assets: ManifestAsset[];
};

/** A rendered frame counts as non-blank when ≥ 0.5 % of its pixels are visible. */
const MIN_COVERAGE = 0.005;
const PHASH_MIN = 10;

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test.describe('Lottie assets in dotlottie-web', () => {
  test('every asset loads and renders first / middle / last frames', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await installHarness(page);
    expect(manifest.assets).toHaveLength(30);
    for (const a of manifest.assets) {
      const r = await page.evaluate(
        (src) => window.lottieHarness!.render(src, 256, ['first', 'mid', 'last']),
        `${HARNESS_ORIGIN}${a.url}`,
      );
      expect(r.totalFrames, `${a.id} frames`).toBe(a.frames);
      expect(r.frames.map((f) => f.frame)).toEqual([
        0,
        Math.floor((a.frames - 1) / 2),
        a.frames - 1,
      ]);
      for (const f of r.frames) {
        expect(f.coverage, `${a.id} frame ${f.frame} is blank`).toBeGreaterThanOrEqual(
          MIN_COVERAGE,
        );
      }
    }
    expect(errors).toEqual([]);
  });

  for (const tone of ['clean', 'roast'] as const) {
    test(`badges are visually distinct (${tone}, pHash ≥ ${PHASH_MIN})`, async ({ page }) => {
      test.setTimeout(60_000);
      const errors = collectErrors(page);
      await installHarness(page);
      const badges = manifest.assets.filter((a) => a.kind === 'badge' && a.tone === tone);
      expect(badges).toHaveLength(10);
      const hashes: { id: string; hash: string }[] = [];
      for (const b of badges) {
        const r = await page.evaluate(
          (src) => window.lottieHarness!.render(src, 256, ['last'], true),
          `${HARNESS_ORIGIN}${b.url}`,
        );
        const rgba = Buffer.from(r.frames[0]!.rgba!, 'base64');
        hashes.push({ id: b.id, hash: phash(lumaOverBlack(rgba), 256) });
      }
      let min = { d: 64, pair: '' };
      for (let i = 0; i < hashes.length; i++) {
        for (let j = i + 1; j < hashes.length; j++) {
          const d = hamming(hashes[i]!.hash, hashes[j]!.hash);
          if (d < min.d) min = { d, pair: `${hashes[i]!.id} ↔ ${hashes[j]!.id}` };
          expect(d, `${hashes[i]!.id} vs ${hashes[j]!.id}`).toBeGreaterThanOrEqual(PHASH_MIN);
        }
      }
      test
        .info()
        .annotations.push({ type: 'min pHash distance', description: `${min.d} (${min.pair})` });
      console.log(`[${tone}] min pHash distance ${min.d} (${min.pair})`);
      expect(errors).toEqual([]);
    });
  }
});

test('style board plays every asset from file:// with no errors', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  const requests: string[] = [];
  page.on('request', (r) => {
    if (!/^(file|data|blob):/.test(r.url())) requests.push(r.url());
  });
  await page.goto(pathToFileURL(join(process.cwd(), 'design/style-board.html')).href);
  await page.waitForFunction(
    () => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true,
    null,
    {
      timeout: 60_000,
    },
  );
  for (const spec of ['first', 'mid', 'last'] as const) {
    const coverage = await page.evaluate(
      (s) =>
        (
          window as unknown as { __board: { inspect(s: string): Record<string, number> } }
        ).__board.inspect(s),
      spec,
    );
    // 10 badges × 2 tones + 4 icons + 3 stickers × 2 tones.
    expect(Object.keys(coverage)).toHaveLength(30);
    for (const [id, c] of Object.entries(coverage))
      expect(c, `${id} @ ${spec}`).toBeGreaterThanOrEqual(MIN_COVERAGE);
  }
  const boardErrors = await page.evaluate(
    () => (window as unknown as { __board: { errors: string[] } }).__board.errors,
  );
  expect(boardErrors).toEqual([]);
  expect(errors).toEqual([]);
  expect(requests, 'the board must not touch the network').toEqual([]);
});
