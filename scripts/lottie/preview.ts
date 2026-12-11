/**
 * `pnpm lottie:preview`: render a PNG contact sheet of the assets (via the real
 * dotLottie player in Google Chrome) for quick visual checks while editing.
 *
 * Usage: pnpm lottie:preview [--filter <substring>] [--frames 0,mid,last] [--cell 256] [--out file.png]
 * Default output: $TMPDIR/gitreel-lottie-sheet.png (never committed).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium } from '@playwright/test';

import { type FrameSpec, HARNESS_ORIGIN, installHarness } from './harness';

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<void> {
  const filter = arg(argv, 'filter') ?? '';
  const frames = (arg(argv, 'frames') ?? 'first,mid,last')
    .split(',')
    .map((f): FrameSpec => (/^\d+$/.test(f) ? Number(f) : (f as FrameSpec)));
  const cell = Number(arg(argv, 'cell') ?? 256);
  const out = arg(argv, 'out') ?? join(tmpdir(), 'gitreel-lottie-sheet.png');
  const manifest = JSON.parse(readFileSync('public/lottie/manifest.json', 'utf8')) as {
    assets: { id: string; url: string }[];
  };
  const items = manifest.assets
    .filter((a) => a.id.includes(filter))
    .map((a) => ({ src: `${HARNESS_ORIGIN}${a.url}`, label: a.id }));
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    await installHarness(page);
    const png = await page.evaluate(
      ([i, f, c]) => window.lottieHarness!.sheet(i, f, c, '#07070C'),
      [items, frames, cell] as const,
    );
    writeFileSync(out, Buffer.from(png, 'base64'));
    console.log(`wrote ${out} (${items.length} assets × ${frames.length} frames)`);
    if (errors.length) console.error(`console errors:\n  ${errors.join('\n  ')}`);
  } finally {
    await browser.close();
  }
}

await main(process.argv.slice(2));
