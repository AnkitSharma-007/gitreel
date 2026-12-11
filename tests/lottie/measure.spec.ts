/**
 * `.json` vs `.lottie` load-time measurement (P09 format decision). Opt-in:
 * `pnpm lottie:measure` (sets LOTTIE_MEASURE=1). Prints a table; asserts nothing
 * beyond both formats loading. Results are recorded in design/README.md.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { expect, test } from '@playwright/test';

import { toDotLottie } from '../../scripts/lottie/dotlottie';
import { HARNESS_ORIGIN, installHarness } from '../../scripts/lottie/harness';

test.skip(!process.env.LOTTIE_MEASURE, 'set LOTTIE_MEASURE=1 (pnpm lottie:measure)');

const RUNS = 15;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

test('json vs .lottie load time', async ({ page }) => {
  test.setTimeout(300_000);
  const dir = join(process.cwd(), 'public/lottie');
  const ids = [
    'streak-machine-clean',
    'commit-cannon-roast',
    'quiet-builder-clean',
    'icon-flame',
    'sticker-shipped-clean',
  ];
  const extra: Record<string, Buffer> = {};
  const sizes: Record<string, { json: number; gzip: number; lottie: number }> = {};
  for (const id of ids) {
    const json = readFileSync(join(dir, `${id}.json`), 'utf8');
    const dl = toDotLottie(id, json);
    extra[`/measure/${id}.lottie`] = dl;
    sizes[id] = {
      json: Buffer.byteLength(json),
      gzip: gzipSync(json, { level: 9 }).length,
      lottie: dl.length,
    };
  }
  await installHarness(page, extra);
  // Warm up the WASM once so neither format pays the instantiate cost.
  await page.evaluate(
    (src) => window.lottieHarness!.loadTime(src, 1),
    `${HARNESS_ORIGIN}/lottie/${ids[0]}.json`,
  );
  const rows: string[] = [
    'asset | json B | json gz B | .lottie B | json ms (median) | .lottie ms (median)',
  ];
  let jsonTotal = 0;
  let lottieTotal = 0;
  for (const id of ids) {
    // Interleave to cancel drift.
    const j: number[] = [];
    const l: number[] = [];
    for (let r = 0; r < RUNS; r++) {
      j.push(
        ...(await page.evaluate(
          (src) => window.lottieHarness!.loadTime(src, 1),
          `${HARNESS_ORIGIN}/lottie/${id}.json`,
        )),
      );
      l.push(
        ...(await page.evaluate(
          (src) => window.lottieHarness!.loadTime(src, 1),
          `${HARNESS_ORIGIN}/measure/${id}.lottie`,
        )),
      );
    }
    jsonTotal += median(j);
    lottieTotal += median(l);
    const s = sizes[id]!;
    rows.push(
      `${id} | ${s.json} | ${s.gzip} | ${s.lottie} | ${median(j).toFixed(2)} | ${median(l).toFixed(2)}`,
    );
  }
  rows.push(`total | | | | ${jsonTotal.toFixed(2)} | ${lottieTotal.toFixed(2)}`);
  console.log(`\n${rows.join('\n')}\n`);
  expect(jsonTotal).toBeGreaterThan(0);
  expect(lottieTotal).toBeGreaterThan(0);
});
