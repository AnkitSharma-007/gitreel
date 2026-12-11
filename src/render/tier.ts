/**
 * Quality-tier detection (plan §2.2.1).
 *
 * - `decideTier(probe, override)`: the pure decision table (unit-tested branch by branch).
 * - `probeMainThread()` / `workerCapabilities()` / `probeWorker()`: capability probes,
 *   including the worker handshake (`answerTierProbe` runs inside the worker).
 * - `runMicroBenchmark()`: the 30-frame p95 check (the clock is injected).
 * - `detectTier()`: all of the above, memoized per session, with the `?tier=` override.
 *
 * Worker-safe. Nothing here reads the clock directly.
 */
import type { RenderTier, Tier } from './types';

/** First-run GPU micro-benchmark: frames rendered and the p95 budget (ms). */
export const BENCHMARK_FRAMES = 30;
export const BENCHMARK_P95_BUDGET_MS = 24;
/** `webglcontextlost` count that drops a session to Lite. */
export const CONTEXT_LOSS_LIMIT = 2;
export const WORKER_PROBE_TIMEOUT_MS = 3000;

/** What the worker handshake reports. */
export interface WorkerCaps {
  offscreenCanvas: boolean;
  /** `new OffscreenCanvas(1, 1).getContext('webgl2')` succeeded in the worker. */
  webgl2: boolean;
  videoEncoder: boolean;
  /** `self.fonts` exists (fonts can be loaded in the worker). */
  fonts: boolean;
}

export interface TierProbe {
  /** A WebGL2 context could be created on the main thread. */
  mainWebgl2: boolean;
  /** `OffscreenCanvas` exists on the main thread. */
  offscreenCanvas: boolean;
  /** `VideoEncoder` exists on the main thread. */
  videoEncoder: boolean;
  /** Worker handshake result; `null` when no worker answered. */
  worker: WorkerCaps | null;
  /** Any H.264 rung encodable. `undefined` = not probed yet (assumed yes; P12 probes). */
  h264?: boolean;
  /** `webglcontextlost` events seen this session. */
  contextLosses?: number;
  /** p95 frame time of the micro-benchmark in ms; `null`/`undefined` = not run. */
  benchmarkP95Ms?: number | null;
}

export type ExportPath = 'worker' | 'main' | 'cards';

export interface TierDecision {
  tier: Tier;
  /** What the compositor renders with (for `D`, the story's A/B/C). */
  render: RenderTier;
  /** Where the video export runs (`cards` = PNG cards only). */
  export: ExportPath;
  /** Human-readable reasons, for the `?debug=1` overlay. */
  reasons: string[];
  /** Set when a `?tier=` override decided it. */
  override?: TierOverride;
}

export type TierOverride = Tier;

// ── Decision ──────────────────────────────────────────────────────────

function workerHasFullGpu(w: WorkerCaps | null): w is WorkerCaps {
  return !!w && w.offscreenCanvas && w.webgl2 && w.videoEncoder && w.fonts;
}

function workerCanExportLite(w: WorkerCaps | null): boolean {
  return !!w && w.offscreenCanvas && w.videoEncoder && w.fonts;
}

/** The decision table of §2.2.1. Pure. */
export function decideTier(probe: TierProbe, override?: TierOverride | null): TierDecision {
  const reasons: string[] = [];
  let render: RenderTier;

  if (!probe.mainWebgl2) {
    render = 'C';
    reasons.push('no WebGL2 on the main thread');
  } else if ((probe.contextLosses ?? 0) >= CONTEXT_LOSS_LIMIT) {
    render = 'C';
    reasons.push(`WebGL context lost ${probe.contextLosses} times`);
  } else if (probe.benchmarkP95Ms != null && probe.benchmarkP95Ms > BENCHMARK_P95_BUDGET_MS) {
    render = 'C';
    reasons.push(
      `GPU benchmark p95 ${probe.benchmarkP95Ms.toFixed(1)} ms > ${BENCHMARK_P95_BUDGET_MS} ms`,
    );
  } else if (workerHasFullGpu(probe.worker)) {
    render = 'A';
    reasons.push('worker has OffscreenCanvas WebGL2, VideoEncoder and fonts');
  } else {
    render = 'B';
    reasons.push(
      probe.worker
        ? `worker lacks ${missingWorkerCaps(probe.worker).join(', ')}`
        : 'no worker handshake',
    );
  }

  let exportPath: ExportPath;
  if (render === 'A') exportPath = 'worker';
  else if (render === 'B') exportPath = probe.videoEncoder ? 'main' : 'cards';
  else if (workerCanExportLite(probe.worker)) exportPath = 'worker';
  else exportPath = probe.videoEncoder ? 'main' : 'cards';

  if (exportPath === 'cards') reasons.push('no VideoEncoder where the export would run');
  if (probe.h264 === false) {
    exportPath = 'cards';
    reasons.push('no encodable H.264 rung');
  }

  const decision: TierDecision = {
    tier: exportPath === 'cards' ? 'D' : render,
    render,
    export: exportPath,
    reasons,
  };
  return override ? applyOverride(decision, override) : decision;
}

function missingWorkerCaps(w: WorkerCaps): string[] {
  const missing: string[] = [];
  if (!w.offscreenCanvas) missing.push('OffscreenCanvas');
  if (!w.webgl2) missing.push('WebGL2');
  if (!w.videoEncoder) missing.push('VideoEncoder');
  if (!w.fonts) missing.push('self.fonts');
  return missing;
}

function applyOverride(d: TierDecision, o: TierOverride): TierDecision {
  const reasons = [...d.reasons, `?tier=${o} override`];
  if (o === 'D') return { tier: 'D', render: d.render, export: 'cards', reasons, override: o };
  const exportPath: ExportPath =
    o === 'A' ? 'worker' : o === 'B' ? 'main' : d.export === 'cards' ? 'main' : d.export;
  return { tier: o, render: o, export: exportPath, reasons, override: o };
}

/**
 * `?tier=` values: `A|B|C|D` (any case), `lite` → C, `full` → A, `cards` → D.
 * Anything else (or absent) → null.
 */
export function parseTierOverride(
  search: string | URLSearchParams | null | undefined,
): TierOverride | null {
  if (!search) return null;
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const raw = params.get('tier')?.trim().toLowerCase();
  if (!raw) return null;
  const map: Record<string, TierOverride> = {
    a: 'A',
    b: 'B',
    c: 'C',
    d: 'D',
    full: 'A',
    lite: 'C',
    cards: 'D',
  };
  return map[raw] ?? null;
}

// ── Probes ────────────────────────────────────────────────────────────

type ProbeScope = typeof globalThis & { fonts?: FontFaceSet; document?: Document };

function tryWebgl2(make: () => HTMLCanvasElement | OffscreenCanvas): boolean {
  try {
    const canvas = make();
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Main-thread capabilities (everything but the worker handshake). */
export function probeMainThread(): Omit<TierProbe, 'worker'> {
  const g = globalThis as ProbeScope;
  return {
    offscreenCanvas: typeof OffscreenCanvas === 'function',
    mainWebgl2:
      typeof g.document !== 'undefined' && tryWebgl2(() => g.document!.createElement('canvas')),
    videoEncoder: typeof VideoEncoder === 'function',
  };
}

/** Run inside a worker: what this worker scope can do. */
export function workerCapabilities(): WorkerCaps {
  const g = globalThis as ProbeScope;
  const offscreenCanvas = typeof OffscreenCanvas === 'function';
  return {
    offscreenCanvas,
    webgl2: offscreenCanvas && tryWebgl2(() => new OffscreenCanvas(1, 1)),
    videoEncoder: typeof VideoEncoder === 'function',
    fonts: 'fonts' in g && g.fonts != null,
  };
}

export const TIER_PROBE = 'gitreel:tier-probe' as const;

export interface TierProbeRequest {
  type: typeof TIER_PROBE;
}

export interface TierProbeResponse {
  type: typeof TIER_PROBE;
  caps: WorkerCaps;
}

/**
 * Worker side of the handshake: call from the worker's `onmessage`. Returns `true` when
 * the message was the probe (and was answered).
 */
export function answerTierProbe(data: unknown, post: (msg: TierProbeResponse) => void): boolean {
  if (!data || typeof data !== 'object' || (data as { type?: unknown }).type !== TIER_PROBE) {
    return false;
  }
  post({ type: TIER_PROBE, caps: workerCapabilities() });
  return true;
}

type ProbeWorker = Pick<Worker, 'postMessage' | 'addEventListener' | 'removeEventListener'>;

/** Main side of the handshake. Resolves the worker's caps, or null on error/timeout. */
export function probeWorker(
  worker: ProbeWorker,
  timeoutMs = WORKER_PROBE_TIMEOUT_MS,
): Promise<WorkerCaps | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (caps: WorkerCaps | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage as EventListener);
      worker.removeEventListener('error', onError);
      resolve(caps);
    };
    const onMessage = (ev: MessageEvent<unknown>) => {
      const d = ev.data as Partial<TierProbeResponse> | null;
      if (d && d.type === TIER_PROBE && d.caps) finish(d.caps);
    };
    const onError = () => finish(null);
    const timer = setTimeout(() => finish(null), timeoutMs);
    worker.addEventListener('message', onMessage as EventListener);
    worker.addEventListener('error', onError);
    try {
      worker.postMessage({ type: TIER_PROBE } satisfies TierProbeRequest);
    } catch {
      finish(null);
    }
  });
}

// ── Benchmark ─────────────────────────────────────────────────────────

/** Nearest-rank percentile (`p` in (0, 1]). */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length)));
  return sorted[rank - 1]!;
}

/**
 * Render `frames` frames and return the p95 frame time in ms. `renderFrame(i)` must
 * include whatever sync makes the work measurable (e.g. a 1-pixel `readPixels`).
 * `now` is injected (e.g. `() => performance.now()`) to keep this module clock-free.
 */
export function runMicroBenchmark(
  renderFrame: (i: number) => void,
  now: () => number,
  frames = BENCHMARK_FRAMES,
): number {
  const samples: number[] = [];
  for (let i = 0; i < frames; i++) {
    const t0 = now();
    renderFrame(i);
    samples.push(now() - t0);
  }
  return percentile(samples, 0.95);
}

// ── Session detection ─────────────────────────────────────────────────

export const TIER_STORAGE_KEY = 'gitreel:tier:v1';

export interface DetectTierOptions {
  /** `location.search`, for `?tier=`. */
  search?: string | URLSearchParams | null;
  /** Starts a worker that answers `answerTierProbe` (terminated after the probe). */
  createWorker?: () => Worker;
  /** Runs the GPU micro-benchmark (P10), resolving its p95 in ms. */
  benchmark?: () => Promise<number | null> | number | null;
  /** Probes H.264 encodability (P12). */
  h264?: () => Promise<boolean | undefined> | boolean | undefined;
  /** Default `sessionStorage` when available. Pass null to disable. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** Override the main-thread probe (tests). */
  probeMain?: () => Omit<TierProbe, 'worker'>;
}

let memo: Promise<TierDecision> | null = null;

function sessionStore(opts: DetectTierOptions): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (opts.storage !== undefined) return opts.storage;
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

function readStored(store: Pick<Storage, 'getItem'> | null): TierDecision | null {
  try {
    const raw = store?.getItem(TIER_STORAGE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as TierDecision;
    return d && typeof d.tier === 'string' && typeof d.render === 'string' ? d : null;
  } catch {
    return null;
  }
}

function writeStored(store: Pick<Storage, 'setItem'> | null, d: TierDecision): void {
  try {
    store?.setItem(TIER_STORAGE_KEY, JSON.stringify(d));
  } catch {
    // Private mode / quota: memo only.
  }
}

async function probeAll(opts: DetectTierOptions): Promise<TierDecision> {
  const main = (opts.probeMain ?? probeMainThread)();
  let worker: WorkerCaps | null = null;
  if (opts.createWorker && main.offscreenCanvas) {
    let w: Worker | null = null;
    try {
      w = opts.createWorker();
      worker = await probeWorker(w);
    } catch {
      worker = null;
    } finally {
      w?.terminate();
    }
  }
  const probe: TierProbe = { ...main, worker };
  if (main.mainWebgl2 && opts.benchmark) {
    try {
      probe.benchmarkP95Ms = await opts.benchmark();
    } catch {
      probe.benchmarkP95Ms = Infinity;
    }
  }
  if (opts.h264) {
    try {
      probe.h264 = await opts.h264();
    } catch {
      probe.h264 = undefined;
    }
  }
  return decideTier(probe);
}

/**
 * The session's tier: probed once, memoized in memory and in `sessionStorage`. A
 * `?tier=` override applies on top and is never stored.
 */
export function detectTier(opts: DetectTierOptions = {}): Promise<TierDecision> {
  const override = parseTierOverride(opts.search);
  const store = sessionStore(opts);
  if (!memo) {
    const stored = readStored(store);
    memo = stored
      ? Promise.resolve(stored)
      : probeAll(opts).then((d) => {
          writeStored(store, d);
          return d;
        });
  }
  return override ? memo.then((d) => applyOverride(d, override)) : memo;
}

/** Drop the session to Lite at runtime (e.g. after a second context loss). */
export function downgradeSessionTier(
  reason: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): Promise<TierDecision> {
  const store = sessionStore({ storage });
  const base = memo ?? Promise.resolve(readStored(store));
  memo = base.then((d) => {
    const next: TierDecision = {
      tier: d?.tier === 'D' ? 'D' : 'C',
      render: 'C',
      export: d?.export === 'cards' ? 'cards' : (d?.export ?? 'main'),
      reasons: [...(d?.reasons ?? []), reason],
    };
    writeStored(store, next);
    return next;
  });
  return memo;
}

/** Forget the memoized decision (tests, or after a settings change). */
export function resetTierMemo(): void {
  memo = null;
}
