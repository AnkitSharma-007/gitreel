// Drives /dev/spike in Google Chrome (H.264 WebCodecs needs the branded channel) and saves
// each export + its metrics. Dev aid for the P03 acceptance checks; not part of the app.
//
//   pnpm dev --port 3100 &   # then:
//   pnpm exec tsx spikes/gpu-encode/scripts/capture.ts http://localhost:3100 /tmp/spike [--headed]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const [base = 'http://localhost:3100', outDir = '/tmp/gitreel-spike', ...flags] = process.argv.slice(2);
const headed = flags.includes('--headed');
// --lan: treat a plain-http LAN origin as secure (simulates a phone hitting the dev server).
const lan = flags.includes('--lan');
const only = flags.find((f) => f.startsWith('--only='))?.slice('--only='.length).split(',');

type Variant = { name: string; button: string; force720?: boolean; loseContext?: boolean };
const VARIANTS: Variant[] = [
  { name: 'worker', button: 'Run in worker' },
  { name: 'main', button: 'Run on main thread' },
  { name: 'worker-720p', button: 'Run in worker', force720: true },
  { name: 'worker-ctxloss', button: 'Run in worker', loseContext: true },
];

async function main() {
  mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: !headed,
    args: lan ? [`--unsafely-treat-insecure-origin-as-secure=${base}`] : [],
  });
  const summary: Record<string, unknown> = {};
  for (const v of VARIANTS.filter((x) => !only || only.includes(x.name))) {
    const page = await browser.newPage();
    const consoleLines: string[] = [];
    page.on('console', (m) => consoleLines.push(`[${m.type()}] ${m.text()}`));
    page.on('pageerror', (e) => consoleLines.push(`[pageerror] ${e.message}`));
    await page.goto(`${base}/dev/spike`, { waitUntil: 'load' });
    await page.waitForFunction(() => {
      const el = document.querySelector<HTMLTextAreaElement>('[data-testid=report]');
      return el?.value.includes('"workerCaps": {') ?? false;
    }, undefined, { timeout: 60_000 });
    if (v.force720) await page.getByLabel('Force 720p Baseline').check();
    if (v.loseContext) await page.getByLabel('Lose GL context at frame 45').check();
    await page.getByRole('button', { name: v.button }).click();
    await page.waitForFunction(
      () => {
        const el = document.querySelector<HTMLTextAreaElement>('[data-testid=report]');
        return el ? (JSON.parse(el.value) as { runs: unknown[] }).runs.length > 0 : false;
      },
      undefined,
      { timeout: 180_000 },
    );
    // Give the GC a chance to surface "VideoFrame was garbage collected" warnings.
    await page.evaluate(() => new Promise((r) => setTimeout(r, 1500)));
    const report = JSON.parse(await page.locator('[data-testid=report]').inputValue()) as {
      runs: unknown[];
    };
    const b64 = await page.evaluate(async () => {
      const video = document.querySelector<HTMLVideoElement>('[data-testid=result] video');
      if (!video) return null;
      const buf = new Uint8Array(await (await fetch(video.src)).arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    });
    if (b64) writeFileSync(join(outDir, `${v.name}.mp4`), Buffer.from(b64, 'base64'));
    writeFileSync(join(outDir, `${v.name}.json`), JSON.stringify(report, null, 2));
    writeFileSync(join(outDir, `${v.name}.console.txt`), consoleLines.join('\n'));
    summary[v.name] = { file: b64 ? `${v.name}.mp4` : null, run: report.runs[0] };
    console.log(`${v.name}: ${b64 ? 'mp4 saved' : 'NO OUTPUT'}; console lines: ${consoleLines.length}`);
    await page.close();
  }
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
