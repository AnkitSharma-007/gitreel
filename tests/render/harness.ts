/**
 * Shared Playwright helpers for the `/dev/scenes` harness (`window.__gitreel`).
 * Used by P08's specs and by P13/P14 golden frames.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

// Type-only: brings in the `window.__gitreel` declaration.
import type {} from '../../app/dev/scenes/_components/harness';

export interface SceneQuery {
  fixture?: string;
  t?: number;
  /** Jump to a scene's start (`hero: true` → its hero frame). */
  scene?: string;
  hero?: boolean;
  ratio?: '9:16' | '16:9';
  tone?: 'clean' | 'roast';
  tier?: 'A' | 'B' | 'C';
  /** `complete` (default) | `mid` | ISO. */
  now?: string;
  capture?: boolean;
  /** Pin the P08 placeholder registry (`?scenes=placeholder`). */
  placeholders?: boolean;
}

export function scenesUrl(q: SceneQuery = {}): string {
  const sp = new URLSearchParams();
  sp.set('fixture', q.fixture ?? 'fixture-polyglot');
  if (q.t != null) sp.set('t', String(q.t));
  if (q.scene) sp.set('scene', q.scene);
  if (q.hero) sp.set('hero', '1');
  sp.set('ratio', q.ratio ?? '9:16');
  sp.set('tone', q.tone ?? 'clean');
  sp.set('tier', q.tier ?? 'C');
  if (q.now) sp.set('now', q.now);
  if (q.capture !== false) sp.set('capture', '1');
  if (q.placeholders) sp.set('scenes', 'placeholder');
  return `/dev/scenes?${sp.toString()}`;
}

/** Open `/dev/scenes` and wait until the compositor has rendered its first frame. */
export async function openScenes(page: Page, q: SceneQuery = {}): Promise<void> {
  await page.goto(scenesUrl(q));
  await page.waitForFunction(() => window.__gitreel?.ready === true, null, { timeout: 60_000 });
}

const GOLDEN_ROOT = path.join(process.cwd(), 'tests', 'render', '__golden__');
const LINUX_GOLDEN_DIR = path.join(GOLDEN_ROOT, 'linux');
/** `UPDATE_GOLDEN=1` (`pnpm golden:update`) rewrites the golden set. */
export const UPDATE_GOLDEN = process.env.UPDATE_GOLDEN === '1';
/**
 * Goldens are machine-specific (font rasterisation, GPU). The reference set comes from
 * the reference Mac. Linux (CI, SwiftShader) keeps its own set under `__golden__/linux/`
 * once one is committed (P17: the CI workflow's `update_goldens` run uploads it); until
 * then Linux compares with the reference set.
 */
export const GOLDEN_DIR =
  process.platform === 'linux' && (UPDATE_GOLDEN || existsSync(LINUX_GOLDEN_DIR))
    ? LINUX_GOLDEN_DIR
    : GOLDEN_ROOT;

/**
 * After a golden mismatch: keep the current frame next to the expected one under
 * `test-results/golden-diff/` (uploaded by CI on failure).
 */
export async function saveGoldenFailure(
  page: Page,
  expectedFile: string,
  t: number,
  scale: number,
): Promise<void> {
  const rel = path.relative(GOLDEN_DIR, expectedFile).replace(/\.png$/, '');
  const base = path.join(process.cwd(), 'test-results', 'golden-diff', rel);
  mkdirSync(path.dirname(base), { recursive: true });
  const cap = await page.evaluate(([time, s]) => window.__gitreel!.capture(time, s), [
    t,
    scale,
  ] as const);
  writeFileSync(`${base}.actual.png`, Buffer.from(cap.png, 'base64'));
  copyFileSync(expectedFile, `${base}.expected.png`);
}
/** Golden frames are stored at half size to keep the repo small (grain defeats PNG compression). */
export const GOLDEN_SCALE = 0.5;
export const GOLDEN_SSIM = 0.995;

/**
 * Compare the current harness frame at `t` with `__golden__/{name}.png` (SSIM ≥
 * `threshold`). With `UPDATE_GOLDEN=1` (`pnpm golden:update`) it (re)writes the file.
 * A missing golden fails unless updating.
 */
export async function expectGolden(
  page: Page,
  name: string,
  t: number,
  threshold = GOLDEN_SSIM,
): Promise<void> {
  const file = path.join(GOLDEN_DIR, `${name}.png`);
  if (UPDATE_GOLDEN) {
    const cap = await page.evaluate(([time, scale]) => window.__gitreel!.capture(time, scale), [
      t,
      GOLDEN_SCALE,
    ] as const);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(cap.png, 'base64'));
    return;
  }
  expect(
    existsSync(file),
    `missing golden ${path.relative(process.cwd(), file)}: run pnpm golden:update`,
  ).toBe(true);
  const png = readFileSync(file).toString('base64');
  const r = await page.evaluate(
    ([b64, time, scale]) => window.__gitreel!.compareGolden(b64, time, scale),
    [png, t, GOLDEN_SCALE] as const,
  );
  expect(r.ssim, `${name}: SSIM ${r.ssim.toFixed(5)} (${r.diff} px differ)`).toBeGreaterThanOrEqual(
    threshold,
  );
}
