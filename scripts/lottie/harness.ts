/**
 * Browser harness for the Lottie assets: serves a blank page, the real
 * `@lottiefiles/dotlottie-web` bundle + WASM from node_modules and the files in
 * `public/lottie/` on a fake origin via Playwright request routing. No app server
 * or app code involved, so it tests exactly what ships.
 *
 * Used by `tests/lottie/*.spec.ts` and `pnpm lottie:preview`.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';

export const HARNESS_ORIGIN = 'https://lottie-harness.test';
const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const LOTTIE_DIR = join(ROOT, 'public', 'lottie');

export function dotLottieDist(): string {
  const require = createRequire(import.meta.url);
  return dirname(require.resolve('@lottiefiles/dotlottie-web'));
}

export interface FrameResult {
  frame: number;
  /** Share of pixels with alpha > 16. */
  coverage: number;
  /** base64 RGBA (straight alpha), when requested. */
  rgba?: string;
}

export interface RenderResult {
  totalFrames: number;
  frames: FrameResult[];
}

export type FrameSpec = number | 'first' | 'mid' | 'last';

declare global {
  interface Window {
    lottieHarness?: {
      ready: boolean;
      render(
        src: string,
        size: number,
        frames: FrameSpec[],
        pixels?: boolean,
      ): Promise<RenderResult>;
      loadTime(src: string, runs: number): Promise<number[]>;
      sheet(
        items: { src: string; label: string }[],
        frames: FrameSpec[],
        cell: number,
        bg: string,
      ): Promise<string>;
    };
  }
}

const PAGE = /* html */ `<!doctype html>
<html><head><meta charset="utf-8"><title>lottie harness</title></head>
<body style="margin:0;background:#07070C">
<script type="module">
import { DotLottie } from '/dotlottie.js';
DotLottie.setWasmUrl('/dotlottie-player.wasm');

async function load(src, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  document.body.append(canvas);
  const player = new DotLottie({
    canvas, src, autoplay: false, loop: false, useFrameInterpolation: false,
    renderConfig: { autoResize: false, devicePixelRatio: 1, freezeOnOffscreen: false },
  });
  await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('load timeout: ' + src)), 15000);
    player.addEventListener('load', () => { clearTimeout(timer); res(); });
    player.addEventListener('loadError', (e) => { clearTimeout(timer); rej(new Error('loadError ' + src + ': ' + String(e.error))); });
  });
  return { player, canvas };
}

function frameOf(spec, total) {
  if (spec === 'first') return 0;
  if (spec === 'mid') return Math.floor((total - 1) / 2);
  if (spec === 'last') return total - 1;
  return spec;
}

function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

window.lottieHarness = {
  ready: true,
  async render(src, size, frames, pixels = false) {
    const { player, canvas } = await load(src, size);
    const total = player.totalFrames;
    const read = document.createElement('canvas');
    read.width = size;
    read.height = size;
    const rc = read.getContext('2d', { willReadFrequently: true });
    const out = [];
    for (const spec of frames) {
      const frame = frameOf(spec, total);
      player.setFrame(frame);
      rc.clearRect(0, 0, size, size);
      rc.drawImage(canvas, 0, 0);
      const d = rc.getImageData(0, 0, size, size).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 16) n++;
      out.push({ frame, coverage: n / (size * size), ...(pixels ? { rgba: b64(d) } : {}) });
    }
    player.destroy();
    canvas.remove();
    return { totalFrames: total, frames: out };
  },
  async loadTime(src, runs) {
    const times = [];
    for (let r = 0; r < runs; r++) {
      const t0 = performance.now();
      const { player, canvas } = await load(src + (src.includes('?') ? '&' : '?') + 'run=' + r, 256);
      player.setFrame(0);
      times.push(performance.now() - t0);
      player.destroy();
      canvas.remove();
    }
    return times;
  },
  async sheet(items, frames, cell, bg) {
    const pad = 28;
    const cols = frames.length;
    const sheet = document.createElement('canvas');
    sheet.width = cols * cell;
    sheet.height = items.length * (cell + pad);
    const sc = sheet.getContext('2d');
    sc.fillStyle = bg;
    sc.fillRect(0, 0, sheet.width, sheet.height);
    for (const [row, item] of items.entries()) {
      const { player, canvas } = await load(item.src, cell);
      for (const [col, spec] of frames.entries()) {
        const f = frameOf(spec, player.totalFrames);
        player.setFrame(f);
        sc.drawImage(canvas, col * cell, row * (cell + pad) + pad);
        sc.fillStyle = '#F5F5F7';
        sc.font = '14px monospace';
        sc.fillText(item.label + ' @' + f, col * cell + 6, row * (cell + pad) + 18);
      }
      player.destroy();
      canvas.remove();
    }
    return sheet.toDataURL('image/png').split(',')[1];
  },
};
</script></body></html>`;

/**
 * Route the harness origin on `page`. `extra` serves additional in-memory files
 * (path → body), e.g. `.lottie` variants for the load-time measurement.
 */
export async function installHarness(
  page: Page,
  extra: Record<string, Buffer | string> = {},
): Promise<void> {
  const dist = dotLottieDist();
  const js = readFileSync(join(dist, 'index.js'));
  const wasm = readFileSync(join(dist, 'dotlottie-player.wasm'));
  await page.route(`${HARNESS_ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    if (p === '/' || p === '/index.html')
      return route.fulfill({ contentType: 'text/html', body: PAGE });
    if (p === '/dotlottie.js') return route.fulfill({ contentType: 'text/javascript', body: js });
    if (p === '/dotlottie-player.wasm')
      return route.fulfill({ contentType: 'application/wasm', body: wasm });
    if (p in extra)
      return route.fulfill({
        contentType: p.endsWith('.json') ? 'application/json' : 'application/zip',
        body: extra[p]!,
      });
    if (p.startsWith('/lottie/') && /^[a-z0-9-]+\.json$/.test(p.slice(8))) {
      try {
        return route.fulfill({
          contentType: 'application/json',
          body: readFileSync(join(LOTTIE_DIR, p.slice(8))),
        });
      } catch {
        return route.fulfill({ status: 404, body: 'not found' });
      }
    }
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await page.goto(`${HARNESS_ORIGIN}/`);
  await page.waitForFunction(() => window.lottieHarness?.ready === true);
}
