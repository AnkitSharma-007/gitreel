/**
 * Helpers for the P10 GPU-layer browser specs: open `/dev/scenes` on the GPU demo
 * registry (`?scenes=dev-layers`) or any registry, at a chosen tier.
 */
import { expect, type Page } from '@playwright/test';

// Type-only: brings in the `window.__gitreel` declaration.
import type {} from '../../../app/dev/scenes/_components/harness';

export interface GpuQuery {
  fixture?: string;
  ratio?: '9:16' | '16:9';
  tone?: 'clean' | 'roast';
  tier?: 'A' | 'B' | 'C';
  t?: number;
  /** `dev-layers` (default) | `placeholder` | `default`. */
  scenes?: 'dev-layers' | 'placeholder' | 'default';
  /** Backing store at the exact logical size (default true). */
  capture?: boolean;
  /** `?bench=1`: run the on-screen frame-time benchmark (human-check tool). */
  bench?: boolean;
}

export function gpuUrl(q: GpuQuery = {}): string {
  const sp = new URLSearchParams();
  sp.set('fixture', q.fixture ?? 'fixture-polyglot');
  sp.set('ratio', q.ratio ?? '9:16');
  sp.set('tone', q.tone ?? 'clean');
  sp.set('tier', q.tier ?? 'A');
  if (q.t != null) sp.set('t', String(q.t));
  const scenes = q.scenes ?? 'dev-layers';
  if (scenes !== 'default') sp.set('scenes', scenes);
  if (q.capture !== false) sp.set('capture', '1');
  if (q.bench) sp.set('bench', '1');
  return `/dev/scenes?${sp.toString()}`;
}

/** Page errors and console errors, collected from the moment this is called. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return errors;
}

export async function openGpu(page: Page, q: GpuQuery = {}): Promise<void> {
  await page.goto(gpuUrl(q));
  await page.waitForFunction(() => window.__gitreel?.ready === true, null, { timeout: 90_000 });
}

export interface GpuInfo {
  tier: string;
  requestedTier: string;
  contextLost: boolean;
  contextLosses: number;
  samples: number;
  halfFloat: boolean;
  lut: 'png' | 'computed';
  output: { w: number; h: number };
  frame: { x: number; y: number; w: number; h: number };
  memory: { geometries: number; textures: number };
  programs: number;
  calls: number;
  targetBytes: number;
  sceneErrors: Record<string, string>;
  lottieReady: boolean;
  disposed: boolean;
  disposeReport: { geometries: number; textures: number; programs: number } | null;
}

export async function gpuInfo(page: Page): Promise<GpuInfo | null> {
  return (await page.evaluate(() => window.__gitreel!.gpuInfo())) as GpuInfo | null;
}

/** Expect the live compositor to be the GPU one at `tier` with no scene errors. */
export async function expectGpu(page: Page, tier: 'A' | 'B' = 'A'): Promise<GpuInfo> {
  const info = await gpuInfo(page);
  expect(info, 'GPU compositor is live').not.toBeNull();
  expect(info!.tier).toBe(tier);
  expect(info!.sceneErrors).toEqual({});
  return info!;
}
