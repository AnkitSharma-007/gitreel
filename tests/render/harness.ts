/**
 * Shared Playwright helpers for the `/dev/scenes` harness (`window.__gitreel`).
 * Used by P08's specs and by P13/P14 golden frames.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

export const GOLDEN_DIR = path.join(process.cwd(), 'tests', 'render', '__golden__');
/** Golden frames are stored at half size to keep the repo small (grain defeats PNG compression). */
export const GOLDEN_SCALE = 0.5;
export const GOLDEN_SSIM = 0.995;
export const UPDATE_GOLDEN = process.env.UPDATE_GOLDEN === '1';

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
