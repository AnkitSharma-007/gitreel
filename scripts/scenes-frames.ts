/**
 * `pnpm scenes:frames --scenes <list> [--tier A|C] [--fixture name] [--out dir] [--base-url url]`
 *
 * Renders each requested scene's hero frame × {9:16, 16:9} × {clean, roast} through
 * `/dev/scenes?capture=1` (Playwright, Google Chrome) and writes
 * `design/frames/{sceneKey}-{9x16|16x9}-{tone}.png` at full size.
 *
 * Scenes can be given as ids (`opener`) or file keys (`01-opener`, `low-activity`).
 * `quiet` / `low-activity` uses a low-activity fixture (`fixture-zero`) unless
 * `--fixture` is set. Starts `pnpm dev` (fixtures mode) if nothing answers at the base URL.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

import { SCENE_FILE_KEYS } from '../src/render/scenes/index.ts';
import type { SceneId } from '../src/render/timeline.ts';
import type {} from '../app/dev/scenes/_components/harness.ts';

const RATIOS = ['9:16', '16:9'] as const;
const TONES = ['clean', 'roast'] as const;
const LOW_FIXTURE = 'fixture-zero';
const DEFAULT_FIXTURE = 'fixture-polyglot';

const { values } = parseArgs({
  options: {
    scenes: { type: 'string' },
    tier: { type: 'string', default: 'C' },
    fixture: { type: 'string' },
    out: { type: 'string', default: 'design/frames' },
    'base-url': { type: 'string', default: 'http://localhost:3000' },
  },
});

function usage(msg: string): never {
  console.error(
    `${msg}\nusage: pnpm scenes:frames --scenes 01-opener,02-heatwave [--tier A|C] [--fixture fixture-x]`,
  );
  process.exit(2);
}

const byKey = new Map<string, SceneId>();
for (const [id, key] of Object.entries(SCENE_FILE_KEYS) as [SceneId, string][]) {
  byKey.set(id, id);
  byKey.set(key, id);
}
if (!values.scenes) usage('missing --scenes');
const scenes = values.scenes.split(',').map((s) => {
  const id = byKey.get(s.trim());
  if (!id) usage(`unknown scene "${s}" (known: ${[...byKey.keys()].join(', ')})`);
  return id;
});
const tier = values.tier.toUpperCase();
if (tier !== 'A' && tier !== 'C') usage('--tier must be A or C');
const baseUrl = values['base-url'].replace(/\/+$/, '');

async function reachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return res.status < 500;
  } catch {
    return false;
  }
}

async function ensureServer(): Promise<ChildProcess | null> {
  if (await reachable(baseUrl)) return null;
  console.log(`starting pnpm dev for ${baseUrl} …`);
  const port = new URL(baseUrl).port || '3000';
  const child = spawn('pnpm', ['dev'], {
    env: { ...process.env, GITHUB_DATA_MODE: 'fixtures', PORT: port },
    stdio: 'ignore',
  });
  for (let i = 0; i < 120; i++) {
    if (await reachable(baseUrl)) return child;
    await new Promise((r) => setTimeout(r, 1000));
  }
  child.kill();
  throw new Error(`dev server did not come up at ${baseUrl}`);
}

const server = await ensureServer();
const browser = await chromium.launch({ channel: 'chrome' });
let written = 0;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('[page]', e.message));
  mkdirSync(values.out, { recursive: true });
  for (const id of scenes) {
    const fixture = values.fixture ?? (id === 'quiet' ? LOW_FIXTURE : DEFAULT_FIXTURE);
    for (const ratio of RATIOS) {
      for (const tone of TONES) {
        const sp = new URLSearchParams({
          fixture,
          scene: id,
          hero: '1',
          ratio,
          tone,
          tier,
          capture: '1',
        });
        await page.goto(`${baseUrl}/dev/scenes?${sp.toString()}`);
        await page.waitForFunction(() => window.__gitreel?.ready === true, null, {
          timeout: 60_000,
        });
        const state = await page.evaluate(() => window.__gitreel!.state());
        if (state.sceneId !== id) {
          console.warn(`skip ${id}: not in ${fixture}'s story (${state.variant}); pass --fixture`);
          continue;
        }
        const cap = await page.evaluate(() => window.__gitreel!.capture());
        const file = path.join(
          values.out,
          `${SCENE_FILE_KEYS[id]}-${ratio.replace(':', 'x')}-${tone}.png`,
        );
        writeFileSync(file, Buffer.from(cap.png, 'base64'));
        written++;
        console.log(`${file}  (${fixture}, t=${state.t.toFixed(2)} s, tier ${state.tier})`);
      }
    }
  }
} finally {
  await browser.close();
  server?.kill();
}
console.log(`${written} frame(s) written`);
