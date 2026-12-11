/**
 * `window.__gitreel`: the API the Playwright harness (`tests/render/**`) and
 * `pnpm scenes:frames` drive. Dev page only.
 */

export interface HarnessState {
  fixture: string;
  t: number;
  frame: number;
  sceneId: string;
  variant: 'full' | 'low';
  duration: number;
  ratio: string;
  tone: string;
  /** Tier the live compositor renders with. */
  tier: string;
  /** Tier requested (`?tier=` or detected). */
  requestedTier: string;
  fontsReady: boolean;
}

export interface CaptureResult {
  /** PNG as base64 (no `data:` prefix). */
  png: string;
  hash: string;
  width: number;
  height: number;
}

export interface CompareResult {
  ssim: number;
  /** Pixels that differ at all. */
  diff: number;
  hashA: string;
  hashB: string;
}

export interface HistoryEntry {
  t: number;
  /** Scene ids that drew their title this frame (both during a transition). */
  drawn: string[];
}

export interface GitReelHarness {
  ready: boolean;
  state(): HarnessState;
  /** Render the live compositor at `t` (P10: optional render options); reports what was drawn. */
  renderAt(
    t: number,
    opts?: { motionBlurSamples?: 1 | 2 | 4 },
  ): { sceneId: string; drawn: string[]; ms: number };
  /** Render `t` (default: current) on a fresh logical-size main-thread canvas. */
  capture(t?: number, scale?: number): Promise<CaptureResult>;
  /** Render `t` in the worker on an OffscreenCanvas and compare with `capture(t)`. */
  compareWorker(t?: number): Promise<CompareResult & { workerFontsReady: boolean }>;
  /** Compare a stored PNG (base64) with `capture(t, scale)`. */
  compareGolden(pngBase64: string, t?: number, scale?: number): Promise<CompareResult>;
  /** Start playback at `speed`× from `from` (default 0), recording `history`. */
  play(speed?: number, from?: number): void;
  pause(): void;
  /** Resolves when playback reaches the end. */
  ended(): Promise<void>;
  history: HistoryEntry[];
  frameTimes(): number[];
  /** Live GPU compositor diagnostics (P10), or null on Lite. */
  gpuInfo(): unknown;
  /** Create, render and dispose a fresh compositor: its diagnostics before/after (P10). */
  disposeProbe(t?: number): Promise<{ before: unknown; after: unknown }>;
  /** GPU-synced frame-time benchmark of the live canvas (P10; `?bench=1` shows it on screen). */
  benchmark(): BenchmarkResult;
}

export interface BenchmarkResult {
  tier: string;
  w: number;
  h: number;
  n: number;
  p50: number;
  p95: number;
  max: number;
  userAgent: string;
}

declare global {
  interface Window {
    __gitreel?: GitReelHarness;
  }
}
