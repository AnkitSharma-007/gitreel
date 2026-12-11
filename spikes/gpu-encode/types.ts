// Spike-only types (throwaway, not production contracts).

export type RunEnv = 'worker' | 'main';

export interface SpikeOptions {
  /** Force rung 6 (720p Constrained Baseline). */
  force720Baseline: boolean;
  /** Lose the WebGL context at this frame (once) to observe loss/restore behavior. */
  loseContextAtFrame: number | null;
}

export interface SpikeAssets {
  /** Absolute URL of the pre-encoded AAC test tone (.m4a). */
  toneUrl: string;
  /** Absolute URL of the dotLottie WASM, self-hosted (no CDN fallback). */
  lottieWasmUrl: string;
  /** Absolute URLs of the woff2 fonts used by the text layer. */
  fonts: { family: string; url: string; weight: string }[];
}

export interface Capabilities {
  env: RunEnv;
  userAgent: string;
  hardwareConcurrency: number | null;
  deviceMemory: number | null;
  offscreenCanvas: boolean;
  webgl2: boolean;
  webgl2Renderer: string | null;
  maxTextureSize: number | null;
  maxSamples: number | null;
  fontsInScope: boolean;
  videoEncoder: boolean;
  videoFrame: boolean;
  audioEncoder: boolean;
  requestAnimationFrame: boolean;
  schedulerYield: boolean;
}

export interface RungAttempt {
  rung: number;
  codec: string;
  width: number;
  height: number;
  hardwareAcceleration: HardwareAcceleration;
  supported: boolean | 'error';
}

export interface Stat {
  p50: number;
  p95: number;
  max: number;
  mean: number;
}

export interface SpikeMetrics {
  env: RunEnv;
  options: SpikeOptions;
  capabilities: Capabilities;
  rungAttempts: RungAttempt[];
  chosenRung: {
    rung: number;
    codec: string;
    width: number;
    height: number;
    bitrate: number;
    hardwareAcceleration: HardwareAcceleration;
  } | null;
  /** How many times the whole export restarted from frame 0 (encoder error / context loss). */
  restarts: { reason: string; atFrame: number; nextRung: number }[];
  frames: number;
  /** CPU time of the compositor's render() call (GL submit, Lottie seek, text draw + upload). */
  renderMs: Stat | null;
  /** Per-frame wall time: render + new VideoFrame + encode() + queue throttle (+ yield on main). */
  frameMs: Stat | null;
  lottieSetFrameMs: Stat | null;
  maxEncodeQueueSize: number;
  setupMs: number;
  encodeLoopMs: number;
  flushMs: number;
  finalizeMs: number;
  totalMs: number;
  outputBytes: number;
  hasAudio: boolean;
  audio: {
    packets: number;
    firstTimestamp: number | null;
    lastEnd: number | null;
    codec: string | null;
    sampleRate: number | null;
    channels: number | null;
  } | null;
  lottie: { totalFrames: number; width: number; height: number } | null;
  contextLoss: {
    lostAtFrame: number;
    restored: boolean;
    restoreMs: number | null;
  } | null;
  jsHeapMB: number | null;
  errors: string[];
  warnings: string[];
}

export type WorkerRequest =
  | { type: 'probe' }
  | { type: 'run'; options: SpikeOptions; assets: SpikeAssets };

export type WorkerResponse =
  | { type: 'probe'; capabilities: Capabilities }
  | { type: 'log'; message: string }
  | { type: 'progress'; value: number; phase: string }
  | { type: 'done'; buffer: ArrayBuffer; metrics: SpikeMetrics }
  | { type: 'failed'; error: string; metrics: SpikeMetrics | null };
