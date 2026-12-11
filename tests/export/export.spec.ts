/**
 * Export engine harness (P12): drives `/dev/export` only (a module harness, not an E2E
 * user journey; plan §7.3). Needs the Google Chrome channel for H.264 WebCodecs.
 *
 * Every exported file is downloaded and checked twice: in the page (`verifyMp4`) and
 * by `pnpm verify:mp4` on disk.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

import type {} from '../../app/dev/export/_components/harness';
import type { ExportRunOptions, ExportRunSummary } from '../../app/dev/export/_components/harness';

const OUT_DIR = path.join(process.cwd(), 'test-results', 'export');
const TSX = path.join(process.cwd(), 'node_modules', '.bin', 'tsx');
const EXPORT_TIMEOUT = 180_000;

// One export at a time: they share the GPU and the hardware encoder.
test.describe.configure({ mode: 'default', timeout: EXPORT_TIMEOUT * 2 });

interface Opened {
  page: Page;
  warnings: string[];
}

async function openExport(page: Page, query: Record<string, string> = {}): Promise<Opened> {
  const warnings: string[] = [];
  const onConsole = (m: ConsoleMessage) => {
    if (m.type() === 'warning' || m.type() === 'error') warnings.push(m.text());
  };
  page.on('console', onConsole);
  page.on('worker', (w) => w.on('console', onConsole));
  const sp = new URLSearchParams({ fixture: 'fixture-polyglot', ...query });
  await page.goto(`/dev/export?${sp.toString()}`);
  await page.waitForFunction(() => window.__gitreelExport?.ready === true, null, {
    timeout: 60_000,
  });
  return { page, warnings };
}

async function run(page: Page, opts: ExportRunOptions): Promise<ExportRunSummary> {
  return page.evaluate((o) => window.__gitreelExport!.run(o), opts);
}

/** Download the current result through the page's link and run `pnpm verify:mp4` on it. */
async function downloadAndVerify(
  page: Page,
  name: string,
  expect_: { ratio: '9:16' | '16:9'; duration: number; audio: boolean },
): Promise<string> {
  mkdirSync(OUT_DIR, { recursive: true });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('[data-testid="download"]'),
  ]);
  const file = path.join(OUT_DIR, `${name}.mp4`);
  await download.saveAs(file);
  const args = [
    'scripts/verify-mp4.ts',
    file,
    '--expect',
    expect_.ratio,
    '--duration',
    String(expect_.duration),
    ...(expect_.audio ? ['--audio'] : []),
  ];
  // Throws (fails the test) on a non-zero exit; prints the check list either way.
  return execFileSync(TSX, args, { encoding: 'utf8' });
}

function expectOk(s: ExportRunSummary) {
  expect(s.error, JSON.stringify(s.error)).toBeUndefined();
  expect(s.ok).toBe(true);
  const failed = s.verdict?.checks.filter((c) => !c.ok) ?? [];
  expect(failed, JSON.stringify(failed)).toEqual([]);
  expect(s.progress.monotonic).toBe(true);
}

const GC_WARNING = /garbage collected|without being closed/i;

for (const ratio of ['9:16', '16:9'] as const) {
  for (const audio of [true, false]) {
    test(`exports ${ratio} ${audio ? 'with' : 'without'} music: 840 frames, 28 s, verify:mp4 passes`, async ({
      page,
    }) => {
      test.setTimeout(EXPORT_TIMEOUT);
      const { warnings } = await openExport(page);
      const s = await run(page, { ratio, audio });
      expectOk(s);
      expect(s.result!.frames).toBe(840);
      expect(s.result!.duration).toBe(28);
      expect(s.result!.hasAudio).toBe(audio);
      expect(s.result!.rung.id).toBe(1);
      expect(s.progress.maxSceneIndex).toBe(6);
      const out = await downloadAndVerify(
        page,
        `polyglot-${ratio.replace(':', 'x')}-${audio ? 'music' : 'silent'}`,
        {
          ratio,
          duration: 28,
          audio,
        },
      );
      expect(out).toContain('PASS');
      expect(warnings.filter((w) => GC_WARNING.test(w))).toEqual([]);
    });
  }
}

test('low-activity fixture exports the 16 s variant: 480 frames with the 16 s music', async ({
  page,
}) => {
  test.setTimeout(EXPORT_TIMEOUT);
  await openExport(page, { fixture: 'fixture-zero' });
  const s = await run(page, { ratio: '9:16', audio: true });
  expectOk(s);
  expect(s.result!.frames).toBe(480);
  expect(s.result!.duration).toBe(16);
  expect(s.result!.hasAudio).toBe(true);
  expect(s.progress.maxSceneIndex).toBe(3);
  const out = await downloadAndVerify(page, 'zero-9x16-music', {
    ratio: '9:16',
    duration: 16,
    audio: true,
  });
  expect(out).toContain('PASS');
});

test('?failEncoderAt=100 retries on the next rung and still produces a valid file', async ({
  page,
}) => {
  test.setTimeout(EXPORT_TIMEOUT);
  await openExport(page);
  const s = await run(page, { ratio: '9:16', audio: true, failEncoderAt: 100 });
  expectOk(s);
  expect(s.progress.sawRetrying).toBe(true);
  expect(s.progress.phases).toContain('retrying');
  expect(s.result!.restarts).toHaveLength(1);
  expect(s.result!.restarts[0]!.reason).toBe('encoder-error');
  expect(s.result!.restarts[0]!.atFrame).toBe(100);
  const failed = s.result!.restarts[0]!.rung;
  const next = s.result!.rung;
  expect(`${next.id}/${next.hardwareAcceleration}`).not.toBe(`${failed}/no-preference`);
});

test('?worker=0 runs on the main thread with progress at ≥ 10 Hz', async ({ page }) => {
  test.setTimeout(EXPORT_TIMEOUT);
  await openExport(page, { worker: '0' });
  const s = await run(page, { ratio: '9:16', audio: true });
  expectOk(s);
  expect(s.result!.path).toBe('main');
  expect(s.progress.encodingHz).toBeGreaterThanOrEqual(10);
});

test('no WebCodecs → capabilities report cards, renderPngCards returns 8 PNGs at 1080×1920', async ({
  page,
}) => {
  await openExport(page, { noWebCodecs: '1' });
  const caps = await page.evaluate(() => window.__gitreelExport!.caps());
  expect(caps.webcodecs).toBe(false);
  expect(caps.exportPath).toBe('cards');
  expect(caps.tier).toBe('D');
  const run_ = await run(page, { ratio: '9:16' });
  expect(run_.ok).toBe(false);
  expect(run_.error?.code).toBe('no-webcodecs');
  const cards = await page.evaluate(() => window.__gitreelExport!.cards());
  expect(cards.count).toBe(8);
  expect(cards.sizes.every(([w, h]) => w === 1080 && h === 1920)).toBe(true);
  expect(cards.types.every((t) => t === 'image/png')).toBe(true);
});

test('memory hygiene: 3 exports + a ratio switch, no VideoFrame GC warnings, old URLs revoked', async ({
  page,
}) => {
  test.setTimeout(EXPORT_TIMEOUT * 2);
  const { warnings } = await openExport(page);
  const urls: string[] = [];
  for (const ratio of ['9:16', '9:16', '16:9'] as const) {
    const s = await run(page, { ratio, audio: true });
    expectOk(s);
    urls.push(s.result!.url);
    const prev = urls[urls.length - 2];
    if (prev)
      expect(await page.evaluate((u) => window.__gitreelExport!.urlAlive(u), prev)).toBe(false);
    expect(await page.evaluate((u) => window.__gitreelExport!.urlAlive(u), s.result!.url)).toBe(
      true,
    );
  }
  // Give the GC a chance to report unclosed frames.
  await page.evaluate(() => new Promise((r) => setTimeout(r, 2000)));
  expect(warnings.filter((w) => GC_WARNING.test(w))).toEqual([]);
});

test('cancel mid-export rejects with cancelled and leaves no worker running', async ({ page }) => {
  test.setTimeout(EXPORT_TIMEOUT);
  await openExport(page);
  const s = await run(page, { ratio: '9:16', audio: true, cancelAt: 0.3 });
  expect(s.ok).toBe(false);
  expect(s.error?.code).toBe('cancelled');
  await expect.poll(() => page.workers().length, { timeout: 5000 }).toBe(0);
});

test('context-loss drill: restarts once, then falls back to Tier C and finishes', async ({
  page,
}) => {
  test.setTimeout(EXPORT_TIMEOUT);
  await openExport(page);
  const caps = await page.evaluate(() => window.__gitreelExport!.caps());
  test.skip(caps.renderTier === 'C', 'no GPU tier on this machine');
  const s = await run(page, { ratio: '9:16', audio: false, loseContextAt: 100 });
  expectOk(s);
  expect(s.result!.restarts.map((r) => r.reason)).toEqual(['context-lost', 'context-lost']);
  expect(s.result!.tier).toBe('C');
});
