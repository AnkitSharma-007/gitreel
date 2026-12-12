/**
 * Main-thread export API (plan §2.3, §5.6). Public contract (owner P12, frozen):
 *
 * - `startExport(job, options?) → { progress$, result, cancel }`: picks the export
 *   worker (Tier A, or Tier C with a capable worker) or the main-thread pipeline (Tier
 *   B, `?worker=0`), builds the `File` and its object URL.
 * - `revokeExport(result)`: frees a result. **At most one result stays alive**: a new
 *   export revokes the previous one.
 * - `prefetchExportAudio(variant)`: fetch the music early (e.g. when the sheet opens).
 * - `parseExportFlags(search)`: the debug flags (`?worker=0`, `?rung=N`, `?tier=lite`,
 *   `?failEncoderAt=N`, `?loseContextAt=N`).
 *
 * mediabunny is never imported statically here: the worker chunk and the dynamic
 * `import('./encode-pipeline')` (main-thread path) carry it.
 */
import { APP_NAME, TARGET_YEAR } from '@/config/app';
import type { Ratio } from '@/core/types';
import { fetchFontBuffers, loadAvatar, loadFonts, type FontBuffer } from '@/render/assets';
import { renderTierOf, renderVariantOf } from '@/render/input';
import { parseTierOverride } from '@/render/tier';
import { frameCount, SCENES } from '@/render/timeline';
import type { RenderTier, RenderVariant } from '@/render/types';
import { createExportWorker, detectCapabilities } from './capabilities';
import { isDesktopUa, isRungId, parseRungOverride } from './codec-ladder';
import type { PipelineJob, PipelineResult } from './encode-pipeline';
import type { WorkerExportRequest, WorkerResponse } from './export.worker';
import {
  ExportError,
  type Capabilities,
  type ExportDebugFlags,
  type ExportHandle,
  type ExportJob,
  type ExportOptions,
  type ExportProgress,
  type ExportResult,
  type ProgressStream,
} from './types';

export { detectCapabilities, resetCapabilities } from './capabilities';

/** How long a cancelled worker gets to stop by itself before it is terminated. */
export const CANCEL_GRACE_MS = 1000;

// ── Debug flags ───────────────────────────────────────────────────────

function intParam(params: URLSearchParams, key: string): number | undefined {
  const raw = params.get(key);
  if (raw == null || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** `?worker=0`, `?rung=N`, `?tier=…`, `?failEncoderAt=N`, `?loseContextAt=N`. */
export function parseExportFlags(
  search: string | URLSearchParams | null | undefined,
): ExportDebugFlags {
  if (!search) return {};
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const flags: ExportDebugFlags = {};
  const worker = params.get('worker')?.trim().toLowerCase();
  if (worker === '0' || worker === 'false' || worker === 'off') flags.worker = false;
  else if (worker === '1' || worker === 'true' || worker === 'on') flags.worker = true;
  const rung = parseRungOverride(params);
  if (rung) flags.rung = rung;
  const tier = parseTierOverride(params);
  if (tier) flags.tier = tier;
  const fail = intParam(params, 'failEncoderAt');
  if (fail !== undefined) flags.failEncoderAt = fail;
  const lose = intParam(params, 'loseContextAt');
  if (lose !== undefined) flags.loseContextAt = lose;
  return flags;
}

// ── Naming ────────────────────────────────────────────────────────────

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** `gitreel-{year}-{login}-9x16.mp4` (plan §2.3, step 6). */
export function exportFileName(login: string, ratio: Ratio, ext = 'mp4'): string {
  return `${slug(APP_NAME)}-${TARGET_YEAR}-${slug(login) || 'user'}-${ratio === '9:16' ? '9x16' : '16x9'}.${ext}`;
}

// ── Assets (memoized per page) ────────────────────────────────────────

/** Same-origin music files (year-agnostic names, P07): exactly 35.0 s / 16.0 s. */
export const MUSIC_URL: Readonly<Record<RenderVariant, string>> = Object.freeze({
  full: '/audio/music-35s.m4a',
  low: '/audio/music-16s.m4a',
});

const audioMemo = new Map<RenderVariant, Promise<ArrayBuffer | null>>();

/** Fetch the music for a variant (memoized; null on failure, which means a silent export). */
export function prefetchExportAudio(variant: RenderVariant): Promise<ArrayBuffer | null> {
  let p = audioMemo.get(variant);
  if (!p) {
    p = fetch(MUSIC_URL[variant])
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .catch(() => null);
    p.then((b) => {
      if (!b) audioMemo.delete(variant); // retry next time
    });
    audioMemo.set(variant, p);
  }
  return p;
}

let fontMemo: Promise<FontBuffer[] | null> | null = null;

function workerFonts(): Promise<FontBuffer[] | null> {
  fontMemo ??= fetchFontBuffers().catch(() => {
    fontMemo = null;
    return null;
  });
  return fontMemo;
}

// ── Progress stream ───────────────────────────────────────────────────

interface Stream extends ProgressStream {
  emit(p: ExportProgress): void;
}

function progressStream(initial: ExportProgress, extra?: (p: ExportProgress) => void): Stream {
  let current = initial;
  const listeners = new Set<(p: ExportProgress) => void>();
  const call = (l: (p: ExportProgress) => void, p: ExportProgress) => {
    try {
      l(p);
    } catch {
      // A listener must not break the export.
    }
  };
  return {
    get current() {
      return current;
    },
    subscribe(listener) {
      listeners.add(listener);
      call(listener, current);
      return () => listeners.delete(listener);
    },
    emit(p) {
      current = p;
      if (extra) call(extra, p);
      for (const l of listeners) call(l, p);
    },
  };
}

// ── Page visibility & wake lock ───────────────────────────────────────

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function whenPageVisible(): Promise<void> {
  if (!pageHidden()) return Promise.resolve();
  return new Promise((resolve) => {
    const on = () => {
      if (pageHidden()) return;
      document.removeEventListener('visibilitychange', on);
      resolve();
    };
    document.addEventListener('visibilitychange', on);
  });
}

type WakeLockNav = Navigator & {
  wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> };
};

/** Keep the screen on while exporting (best effort; re-acquired when the tab returns). */
function holdWakeLock(): () => void {
  const nav = globalThis.navigator as WakeLockNav | undefined;
  if (!nav?.wakeLock || typeof document === 'undefined') return () => undefined;
  let sentinel: { release(): Promise<void> } | null = null;
  let active = true;
  const acquire = () => {
    nav.wakeLock!.request('screen').then(
      (s) => {
        if (active) sentinel = s;
        else void s.release().catch(() => undefined);
      },
      () => undefined,
    );
  };
  const onVisible = () => {
    if (!pageHidden() && active) acquire();
  };
  acquire();
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    active = false;
    document.removeEventListener('visibilitychange', onVisible);
    void sentinel?.release().catch(() => undefined);
    sentinel = null;
  };
}

// ── Runs ──────────────────────────────────────────────────────────────

type Meta = Omit<PipelineResult, 'buffer'>;

interface RunArgs {
  job: Omit<PipelineJob, 'fontsReady' | 'avatar' | 'audio'>;
  audio: ArrayBuffer | null;
  signal: AbortSignal;
  onProgress(p: ExportProgress): void;
  onLog(message: string): void;
}

/** Thrown when the worker script itself failed (→ the main-thread fallback). */
class WorkerStartFailure extends Error {}

async function runInWorker(a: RunArgs): Promise<{ buffer: ArrayBuffer; meta: Meta }> {
  const [fonts, avatar] = await Promise.all([
    workerFonts(),
    loadAvatar(a.job.stats.profile.login, { signal: a.signal }),
  ]);
  if (a.signal.aborted) {
    avatar?.close();
    throw new ExportError('cancelled', 'export cancelled');
  }
  const worker = createExportWorker();
  let settled = false;
  let heard = false;
  return new Promise<{ buffer: ArrayBuffer; meta: Meta }>((resolve, reject) => {
    const onVisibility = () =>
      worker.postMessage({ type: 'visibility', hidden: pageHidden() } satisfies {
        type: 'visibility';
        hidden: boolean;
      });
    const cleanup = (terminateNow: boolean) => {
      settled = true;
      a.signal.removeEventListener('abort', onAbort);
      if (typeof document !== 'undefined')
        document.removeEventListener('visibilitychange', onVisibility);
      if (terminateNow) worker.terminate();
    };
    const onAbort = () => {
      if (settled) return;
      worker.postMessage({ type: 'cancel' });
      cleanup(false);
      // Give the pipeline a moment to close its frames and encoder, then make sure.
      const timer = setTimeout(() => worker.terminate(), CANCEL_GRACE_MS);
      worker.addEventListener('message', (ev: MessageEvent<WorkerResponse>) => {
        if (ev.data?.type === 'failed' || ev.data?.type === 'done') {
          clearTimeout(timer);
          worker.terminate();
        }
      });
      reject(new ExportError('cancelled', 'export cancelled'));
    };
    worker.addEventListener('message', (ev: MessageEvent<WorkerResponse>) => {
      if (settled) return;
      const msg = ev.data;
      heard = true;
      if (msg.type === 'progress') a.onProgress(msg.progress);
      else if (msg.type === 'log') a.onLog(msg.message);
      else if (msg.type === 'done') {
        cleanup(true);
        resolve({ buffer: msg.buffer, meta: msg.meta });
      } else if (msg.type === 'failed') {
        cleanup(true);
        reject(new ExportError(msg.code, msg.message));
      }
    });
    worker.addEventListener('error', (ev) => {
      if (settled) return;
      cleanup(true);
      const message = ev.message || 'export worker failed to start';
      reject(heard ? new ExportError('encode-failed', message) : new WorkerStartFailure(message));
    });
    a.signal.addEventListener('abort', onAbort);
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', onVisibility);

    const audio = a.audio ? a.audio.slice(0) : null; // keep the memoized copy intact
    const req: WorkerExportRequest = {
      type: 'export',
      job: a.job,
      audio,
      fonts: fonts ?? [],
      avatar,
      hidden: pageHidden(),
    };
    const transfer: Transferable[] = [];
    if (audio) transfer.push(audio);
    if (avatar) transfer.push(avatar);
    worker.postMessage(req, transfer);
  });
}

async function runOnMain(a: RunArgs): Promise<{ buffer: ArrayBuffer; meta: Meta }> {
  const [{ encodeWrapped }, fontsReady, avatar] = await Promise.all([
    import('./encode-pipeline'),
    loadFonts().catch(() => false),
    loadAvatar(a.job.stats.profile.login, { signal: a.signal }),
  ]);
  try {
    const { buffer, ...meta } = await encodeWrapped(
      { ...a.job, audio: a.audio, fontsReady, avatar },
      {
        scope: 'main',
        makeCanvas: (w, h) => {
          if (typeof document !== 'undefined') {
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            return c;
          }
          return new OffscreenCanvas(w, h);
        },
        onProgress: a.onProgress,
        signal: a.signal,
        isHidden: pageHidden,
        whenVisible: whenPageVisible,
        log: a.onLog,
      },
    );
    return { buffer, meta };
  } finally {
    avatar?.close();
  }
}

// ── Results ───────────────────────────────────────────────────────────

let current: ExportResult | null = null;

/** The export result currently alive (at most one), or null. */
export function currentExport(): ExportResult | null {
  return current;
}

/** Revoke a result's object URL. Safe to call twice. */
export function revokeExport(result: ExportResult | null | undefined): void {
  if (!result) return;
  try {
    URL.revokeObjectURL(result.url);
  } catch {
    // Already revoked.
  }
  if (current === result) current = null;
}

function initialProgress(variant: RenderVariant): ExportProgress {
  const tv = variant === 'low' ? 'low-activity' : 'full';
  return {
    phase: 'preparing',
    progress: 0,
    sceneIndex: 0,
    sceneCount: SCENES[tv].length,
    frame: 0,
    frames: frameCount(tv),
    attempt: 0,
  };
}

/** Resolve the tier and the path for a job (debug overrides on top of the capabilities). */
export function planExport(
  caps: Capabilities,
  debug: ExportDebugFlags,
):
  | { tier: RenderTier; path: 'worker' | 'main' }
  | { cards: true; code: 'no-webcodecs' | 'no-h264' } {
  if (!caps.webcodecs) return { cards: true, code: 'no-webcodecs' };
  const o = debug.tier;
  if (o === 'D') return { cards: true, code: 'no-webcodecs' };
  if (!o && caps.exportPath === 'cards') {
    const noH264 = caps.h264['9:16'].length === 0 && caps.h264['16:9'].length === 0;
    return { cards: true, code: noH264 ? 'no-h264' : 'no-webcodecs' };
  }
  const tier: RenderTier = o ? renderTierOf(o) : caps.renderTier;
  let path: 'worker' | 'main' =
    o === 'A' ? 'worker' : o === 'B' ? 'main' : caps.exportPath === 'worker' ? 'worker' : 'main';
  if (debug.worker === false) path = 'main';
  else if (debug.worker === true) path = 'worker';
  return { tier, path };
}

/**
 * Start an export. Revokes the previous result (one alive at a time). The returned
 * `result` rejects with an `ExportError`: `no-webcodecs` / `no-h264` mean "use PNG
 * cards" (`renderPngCards`).
 */
export function startExport(job: ExportJob, options: ExportOptions = {}): ExportHandle {
  const t0 = performance.now();
  revokeExport(current);
  const variant = renderVariantOf(job.stats);
  const controller = new AbortController();
  const ext = options.signal;
  if (ext) {
    if (ext.aborted) controller.abort();
    else ext.addEventListener('abort', () => controller.abort(), { once: true });
  }
  const stream = progressStream(initialProgress(variant), options.onProgress);
  const log = (m: string) => {
    try {
      options.onLog?.(m);
    } catch {
      // Ignore listener errors.
    }
  };

  const result = (async (): Promise<ExportResult> => {
    if (job.variant && job.variant !== variant) {
      throw new ExportError(
        'invalid-job',
        `variant ${job.variant} does not match the stats (${variant})`,
      );
    }
    const search = typeof location !== 'undefined' ? location.search : '';
    const debug: ExportDebugFlags = { ...parseExportFlags(search), ...options.debug };
    if (debug.rung !== undefined && !isRungId(debug.rung)) delete debug.rung;
    const caps = await detectCapabilities({ search });
    const plan = planExport(caps, debug);
    if ('cards' in plan) {
      throw new ExportError(
        plan.code,
        plan.code === 'no-h264' ? 'no encodable H.264 rung' : 'no WebCodecs video encoder',
      );
    }
    log(
      `export: tier ${plan.tier}, ${plan.path} thread, ratio ${job.ratio}, music ${job.withAudio ? 'on' : 'off'}`,
    );
    const releaseWakeLock = holdWakeLock();
    try {
      const audio = job.withAudio ? await prefetchExportAudio(variant) : null;
      if (controller.signal.aborted) throw new ExportError('cancelled', 'export cancelled');
      const nav = globalThis.navigator;
      const args: RunArgs = {
        job: {
          stats: job.stats,
          tone: job.tone,
          ratio: job.ratio,
          tier: plan.tier,
          withAudio: job.withAudio,
          desktop: isDesktopUa(nav?.userAgent ?? '', nav?.maxTouchPoints ?? 0),
          debug,
        },
        audio,
        signal: controller.signal,
        onProgress: (p) => stream.emit(p),
        onLog: log,
      };
      const prepareStart = performance.now();
      let path = plan.path;
      let out: { buffer: ArrayBuffer; meta: Meta };
      try {
        out = path === 'worker' ? await runInWorker(args) : await runOnMain(args);
      } catch (e) {
        if (!(e instanceof WorkerStartFailure)) throw e;
        log(`export worker failed (${e.message}): falling back to the main thread`);
        path = 'main';
        out = await runOnMain(args);
      }
      const { buffer, meta } = out;
      const file = new File([buffer], exportFileName(job.stats.profile.login, job.ratio), {
        type: 'video/mp4',
      });
      const url = URL.createObjectURL(file);
      const res: ExportResult = {
        file,
        url,
        rung: meta.rung,
        hasAudio: meta.hasAudio,
        ms: Math.round(performance.now() - t0),
        bytes: file.size,
        ratio: job.ratio,
        tier: meta.tier,
        path,
        frames: meta.frames,
        duration: meta.duration,
        restarts: meta.restarts,
        diagnostics: {
          probes: meta.probes,
          warnings: meta.warnings,
          timings: {
            prepareMs: Math.max(0, Math.round(performance.now() - prepareStart - meta.ms)),
            ...meta.timings,
          },
        },
      };
      if (current && current !== res) revokeExport(current);
      current = res;
      return res;
    } finally {
      releaseWakeLock();
    }
  })().catch((e: unknown) => {
    if (controller.signal.aborted) throw new ExportError('cancelled', 'export cancelled');
    throw e instanceof ExportError
      ? e
      : new ExportError('encode-failed', e instanceof Error ? e.message : String(e));
  });
  result.catch(() => undefined); // callers may cancel without awaiting

  return {
    progress$: stream,
    result,
    cancel: () => controller.abort(),
  };
}
