/**
 * Video export contracts (plan §2.3, §5.6): what the export engine (`src/video`) and the
 * export UI (P15) agree on.
 *
 * FROZEN CONTRACT (owner P12). Consumers: P15 (export sheet), P17 (QA). Changing a shape
 * needs owner approval (CONTRIBUTING.md, "Stable interfaces").
 *
 * Types only, plus the small `ExportError` class. No mediabunny, no DOM access.
 */
import type { Ratio, Tone, WrappedStats } from '@/core/types';
import type { InAppBrowser } from '@/lib/ua';
import type { RenderTier, RenderVariant, Tier } from '@/render/types';
import type { SceneId } from '@/render/timeline';

// ── Codec ladder ──────────────────────────────────────────────────────

/** Ladder rungs of plan §2.3: 1–3 at 1080p (10 Mbps), 4–6 at 720p (5 Mbps). */
export type RungId = 1 | 2 | 3 | 4 | 5 | 6;

export type H264Profile = 'high' | 'main' | 'baseline';

/** One concrete encoder configuration: a rung, sized for a ratio, with an acceleration hint. */
export interface CodecRung {
  id: RungId;
  /** `avc1.PPCCLL`, e.g. `avc1.640028`. */
  codec: string;
  profile: H264Profile;
  /** `'4.0'` (rungs 1–3) or `'3.1'` (rungs 4–6). */
  level: '4.0' | '3.1';
  /** Even pixel sizes: 1080×1920 / 1920×1080 or 720×1280 / 1280×720. */
  width: number;
  height: number;
  /** Bits per second (VBR target). */
  bitrate: number;
  hardwareAcceleration: HardwareAcceleration;
}

// ── Capabilities ──────────────────────────────────────────────────────

/** Where an export runs. `cards` = no video, PNG cards only (Tier D). */
export type ExportPath = 'worker' | 'main' | 'cards';

/** What this browser can export (`detectCapabilities()`, memoized). */
export interface Capabilities {
  /** `VideoEncoder` + `VideoFrame` exist where the export would run. */
  webcodecs: boolean;
  /** Encodable rungs per ratio (`VideoEncoder.isConfigSupported`), best first. */
  h264: Readonly<Record<Ratio, readonly RungId[]>>;
  /** The export worker reported OffscreenCanvas WebGL2 + `VideoEncoder` + `self.fonts`. */
  workerGpu: boolean;
  /** `navigator.canShare({ files: [mp4] })` is true (Web Share with files). */
  shareFiles: boolean;
  /** In-app WebView detected from the UA (§5.6 list), else null. */
  inAppBrowser: InAppBrowser | null;
  /** The session tier (`D` = PNG cards). The story and the export use the same one. */
  tier: Tier;
  /** What the compositor renders with (for `D`, the story's A/B/C). */
  renderTier: RenderTier;
  exportPath: ExportPath;
  /** Human-readable reasons for the `?debug=1` report. */
  reasons: readonly string[];
}

// ── Jobs & progress ───────────────────────────────────────────────────

export interface ExportJob {
  stats: WrappedStats;
  tone: Tone;
  ratio: Ratio;
  /** Mux the pre-encoded music (`/audio/music-35s.m4a` or `-16s`). */
  withAudio: boolean;
  /**
   * The story variant. Defaults to the one `stats` implies (`flags.lowActivity` → `'low'`,
   * 16 s); when set it must match it.
   */
  variant?: RenderVariant;
}

/**
 * `preparing` (fonts, audio, compositor) → `encoding` → `finalizing` → `done`.
 * `retrying` = restarting from frame 0 (encoder error on the next rung, context loss,
 * or a codec reclaimed in the background); progress starts again from 0 after it.
 */
export type ExportPhase = 'preparing' | 'encoding' | 'finalizing' | 'retrying' | 'done';

export interface ExportProgress {
  phase: ExportPhase;
  /** 0..1, monotonic within one attempt. */
  progress: number;
  /** Index of the scene being encoded (`SCENES[variant]`), 0-based. */
  sceneIndex: number;
  /** Scenes in this story (7, or 4 for low activity). */
  sceneCount: number;
  /** Frames encoded so far in this attempt, and the total (1050 or 480). */
  frame: number;
  frames: number;
  /** 0 for the first attempt, +1 per restart. */
  attempt: number;
  /** Set with `retrying`: why the export restarted. */
  reason?: ExportRestartReason;
}

export type ExportRestartReason =
  /** The encoder errored at runtime: next rung. */
  | 'encoder-error'
  /** `webglcontextlost`: same rung, fresh canvas (the second loss also drops to Tier C). */
  | 'context-lost'
  /** The encoder errored while the tab was hidden (codec reclaimed): same rung, once. */
  | 'backgrounded';

export interface ExportRestart {
  reason: ExportRestartReason;
  /** Frame the attempt failed at. */
  atFrame: number;
  /** Rung of the failed attempt. */
  rung: RungId;
  message: string;
}

export interface ExportResult {
  /** `video/mp4`, named `{app}-{year}-{login}-{9x16|16x9}.mp4`. */
  file: File;
  /** Object URL of `file`. Revoke with `revokeExport()` (a new export revokes it too). */
  url: string;
  rung: CodecRung;
  /** False when the music was off, or failed (the UI shows "Exported without music"). */
  hasAudio: boolean;
  /** Wall time from `startExport` to the file, ms. */
  ms: number;
  bytes: number;
  ratio: Ratio;
  /** The tier the frames were rendered with (C after a context-loss drop). */
  tier: RenderTier;
  /** Where the encode ran. */
  path: 'worker' | 'main';
  frames: number;
  /** Seconds: 35 or 16. */
  duration: number;
  restarts: readonly ExportRestart[];
  /** For the `?debug=1` report and the `/dev/export` harness. */
  diagnostics: ExportDiagnostics;
}

export interface ExportDiagnostics {
  /** Every ladder candidate probed in the encoding scope, in try order. */
  probes: readonly { rung: CodecRung; supported: boolean | 'error' }[];
  warnings: readonly string[];
  timings: {
    /** Fonts, avatar, music and worker start-up before the pipeline ran. */
    prepareMs: number;
    /** Pipeline: compositor + encoder set-up of the successful attempt. */
    setupMs: number;
    /** The frame loop of the successful attempt. */
    loopMs: number;
    flushMs: number;
    finalizeMs: number;
    renderP50Ms: number;
    renderP95Ms: number;
    /** Highest `encodeQueueSize` seen. */
    maxQueue: number;
  };
}

/** Debug overrides (`?worker=0`, `?rung=N`, `?tier=lite`, `?failEncoderAt=N`, `?loseContextAt=N`). */
export interface ExportDebugFlags {
  /** `false` forces the main-thread pipeline. */
  worker?: boolean;
  /** Force one rung (with its `prefer-software` retry on desktop for rungs 1–3). */
  rung?: RungId;
  /** Tier override, same values as the story's `?tier=`. */
  tier?: Tier;
  /** Test hook: simulate an encoder runtime error at this frame (first attempt only). */
  failEncoderAt?: number;
  /** Test hook: lose the WebGL context at this frame (every GPU attempt: restart, then Tier C). */
  loseContextAt?: number;
}

export interface ExportOptions {
  debug?: ExportDebugFlags;
  /** Also delivered through `ExportHandle.progress$`. */
  onProgress?(p: ExportProgress): void;
  /** Pipeline log lines (rung choice, restarts, warnings). */
  onLog?(message: string): void;
  /** Aborting it is the same as `cancel()`. */
  signal?: AbortSignal;
}

/** A tiny observable of progress events (the latest value is replayed to new subscribers). */
export interface ProgressStream {
  readonly current: ExportProgress;
  subscribe(listener: (p: ExportProgress) => void): () => void;
}

export interface ExportHandle {
  progress$: ProgressStream;
  /** Rejects with an `ExportError` (`code: 'cancelled'` after `cancel()`). */
  result: Promise<ExportResult>;
  /** Stop the export, terminate its worker and free everything. Idempotent. */
  cancel(): void;
}

// ── PNG cards (Tier D) ────────────────────────────────────────────────

export interface PngCard {
  /** `image/png`, 1080×1920. */
  file: File;
  /** Object URL of `file`. */
  url: string;
  /** The scene the card shows; the last card is the finale's end frame. */
  sceneId: SceneId;
  /** Global time rendered, seconds. */
  t: number;
}

export interface PngCardsResult {
  /** 8 cards for the full story (7 hero frames + the finale card), 5 for low activity. */
  cards: readonly PngCard[];
  ms: number;
  tier: RenderTier;
}

// ── Errors ────────────────────────────────────────────────────────────

export type ExportErrorCode =
  /** `cancel()` or the signal aborted. */
  | 'cancelled'
  /** No `VideoEncoder` where the export would run (use PNG cards). */
  | 'no-webcodecs'
  /** No encodable H.264 rung (use PNG cards). */
  | 'no-h264'
  /** Every attempt failed (encoder, context, muxer). */
  | 'encode-failed'
  /** The job is invalid (e.g. a `variant` that contradicts `stats`). */
  | 'invalid-job';

export class ExportError extends Error {
  readonly code: ExportErrorCode;

  constructor(code: ExportErrorCode, message: string) {
    super(message);
    this.name = code === 'cancelled' ? 'AbortError' : 'ExportError';
    this.code = code;
  }
}

export function isExportError(e: unknown): e is ExportError {
  return e instanceof ExportError;
}
