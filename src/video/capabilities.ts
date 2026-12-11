/**
 * `detectCapabilities()` (plan §2.2.1, §2.3 "Worker vs main thread", §5.6): what this
 * browser can export, memoized per page.
 *
 * - The session tier from `detectTier()` (shared with the story, so both use the same
 *   tier), with the H.264 probe plugged in.
 * - The export worker's own handshake (`VideoEncoder`, `self.fonts`,
 *   `OffscreenCanvas.getContext('webgl2')`): it decides worker vs main thread.
 * - `VideoEncoder.isConfigSupported` per ratio (the codec ladder).
 * - `navigator.canShare({ files })` against a tiny probe file, and in-app WebView UA
 *   detection.
 *
 * No mediabunny here (story-path safe): the worker loads the pipeline lazily.
 */
import type { Ratio } from '@/core/types';
import { detectInAppBrowser } from '@/lib/ua';
import { detectTier, probeWorker, type TierDecision, type WorkerCaps } from '@/render/tier';
import { isDesktopUa, probe, rungIds } from './codec-ladder';
import type { Capabilities, ExportPath, RungId } from './types';

/** Starts the export worker (it answers the tier handshake). */
export function createExportWorker(): Worker {
  return new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
}

export interface DetectOptions {
  /** `location.search` (for `?tier=`). */
  search?: string;
  /** Skip the worker handshake (e.g. `?worker=0`). */
  skipWorker?: boolean;
}

export interface CapabilityInputs {
  decision: TierDecision;
  /** Main-thread `VideoEncoder` + `VideoFrame`. */
  webcodecs: boolean;
  worker: WorkerCaps | null;
  h264: Record<Ratio, RungId[]>;
  shareFiles: boolean;
  userAgent: string;
}

/** Pure: combine the probes into `Capabilities` (unit-tested). */
export function combineCapabilities(i: CapabilityInputs): Capabilities {
  const reasons = [...i.decision.reasons];
  const anyH264 = i.h264['9:16'].length > 0 || i.h264['16:9'].length > 0;
  const workerGpu =
    !!i.worker &&
    i.worker.offscreenCanvas &&
    i.worker.webgl2 &&
    i.worker.videoEncoder &&
    i.worker.fonts;
  const workerLite =
    !!i.worker && i.worker.offscreenCanvas && i.worker.videoEncoder && i.worker.fonts;
  const renderTier = i.decision.render;

  let exportPath: ExportPath = i.decision.export;
  if (!i.webcodecs) {
    exportPath = 'cards';
    reasons.push('no VideoEncoder on this page');
  } else if (!anyH264) {
    exportPath = 'cards';
    reasons.push('no encodable H.264 rung');
  } else if (exportPath === 'worker' && !(renderTier === 'C' ? workerLite : workerGpu)) {
    // The memoized decision may predate this worker: trust the fresh handshake.
    exportPath = 'main';
    reasons.push('export worker handshake failed: main-thread export');
  } else if (exportPath === 'cards' && i.decision.override !== 'D') {
    // The session decided cards before this page could encode (e.g. a stale memo).
    exportPath =
      renderTier === 'A' && workerGpu
        ? 'worker'
        : renderTier === 'C' && workerLite
          ? 'worker'
          : 'main';
  }

  return {
    webcodecs: i.webcodecs,
    h264: { '9:16': i.h264['9:16'], '16:9': i.h264['16:9'] },
    workerGpu,
    shareFiles: i.shareFiles,
    inAppBrowser: detectInAppBrowser(i.userAgent),
    tier: exportPath === 'cards' ? 'D' : renderTier,
    renderTier,
    exportPath,
    reasons,
  };
}

/** `navigator.canShare({ files: [mp4] })` (false when absent or throwing). */
export function canShareFiles(nav: Navigator | undefined = globalThis.navigator): boolean {
  try {
    if (!nav || typeof nav.canShare !== 'function' || typeof File !== 'function') return false;
    const file = new File([new Uint8Array(8)], 'probe.mp4', { type: 'video/mp4' });
    return nav.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export function hasWebCodecs(): boolean {
  return typeof VideoEncoder === 'function' && typeof VideoFrame === 'function';
}

async function handshake(): Promise<WorkerCaps | null> {
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
  let w: Worker | null = null;
  try {
    w = createExportWorker();
    return await probeWorker(w);
  } catch {
    return null;
  } finally {
    w?.terminate();
  }
}

async function probeH264(desktop: boolean): Promise<Record<Ratio, RungId[]>> {
  if (!hasWebCodecs()) return { '9:16': [], '16:9': [] };
  const [portrait, landscape] = await Promise.all([
    probe('9:16', { desktop }),
    probe('16:9', { desktop }),
  ]);
  return { '9:16': rungIds(portrait.supported), '16:9': rungIds(landscape.supported) };
}

let memo: Promise<Capabilities> | null = null;

/** The export capabilities of this page (memoized; `resetCapabilities()` forgets them). */
export function detectCapabilities(opts: DetectOptions = {}): Promise<Capabilities> {
  memo ??= (async () => {
    const ua = globalThis.navigator?.userAgent ?? '';
    const desktop = isDesktopUa(ua, globalThis.navigator?.maxTouchPoints ?? 0);
    const search = opts.search ?? (typeof location !== 'undefined' ? location.search : '');
    const h264P = probeH264(desktop);
    const [decision, worker, h264] = await Promise.all([
      detectTier({
        search,
        createWorker: typeof Worker === 'function' ? createExportWorker : undefined,
        h264: async () => {
          const r = await h264P;
          return r['9:16'].length > 0 || r['16:9'].length > 0;
        },
      }),
      opts.skipWorker ? Promise.resolve(null) : handshake(),
      h264P,
    ]);
    return combineCapabilities({
      decision,
      webcodecs: hasWebCodecs(),
      worker,
      h264,
      shareFiles: canShareFiles(),
      userAgent: ua,
    });
  })();
  return memo;
}

/** Forget the memoized capabilities (dev harness, tests). */
export function resetCapabilities(): void {
  memo = null;
}
