/**
 * Export worker (plan §2.3, Tier A / Tier C-in-worker).
 *
 * - Answers the tier handshake (`answerTierProbe`): `VideoEncoder`, `self.fonts` and
 *   `OffscreenCanvas.getContext('webgl2')` in this scope.
 * - `export`: registers the transferred font bytes in `self.fonts`, takes the
 *   transferred avatar bitmap, runs `encodeWrapped` on an `OffscreenCanvas` and
 *   transfers the MP4 `ArrayBuffer` back (no copy).
 *
 * Only the handshake is loaded up front: the pipeline (mediabunny, the renderer) is
 * imported on the first `export` message, so a capability probe stays cheap.
 */
import type { FontBuffer } from '@/render/assets';
import { answerTierProbe } from '@/render/tier';
import type { PipelineJob, PipelineResult } from './encode-pipeline';
import { ExportError, type ExportErrorCode, type ExportProgress } from './types';

export interface WorkerExportRequest {
  type: 'export';
  job: Omit<PipelineJob, 'fontsReady' | 'avatar' | 'audio'>;
  /** Music bytes (transferred). */
  audio: ArrayBuffer | null;
  fonts: FontBuffer[];
  /** Transferred; closed by the worker when the export ends. */
  avatar: ImageBitmap | null;
  hidden: boolean;
}

export type WorkerRequest =
  WorkerExportRequest | { type: 'cancel' } | { type: 'visibility'; hidden: boolean };

export type WorkerResponse =
  | { type: 'progress'; progress: ExportProgress }
  | { type: 'log'; message: string }
  | { type: 'done'; buffer: ArrayBuffer; meta: Omit<PipelineResult, 'buffer'> }
  | { type: 'failed'; code: ExportErrorCode; message: string };

// The tsconfig uses the DOM lib, so type the worker scope by hand.
const scope = self as unknown as {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<unknown>) => void) | null;
};
const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  scope.postMessage(msg, transfer);

const controller = new AbortController();
let hidden = false;
let visibleWaiters: (() => void)[] = [];
let started = false;

async function runExport(req: WorkerExportRequest): Promise<void> {
  hidden = req.hidden;
  const [{ encodeWrapped }, { loadFontBuffers }] = await Promise.all([
    import('./encode-pipeline'),
    import('@/render/assets'),
  ]);
  const fontsReady = await loadFontBuffers(req.fonts);
  try {
    const { buffer, ...meta } = await encodeWrapped(
      { ...req.job, audio: req.audio, fontsReady, avatar: req.avatar },
      {
        scope: 'worker',
        makeCanvas: (w, h) => new OffscreenCanvas(w, h),
        onProgress: (progress) => post({ type: 'progress', progress }),
        signal: controller.signal,
        isHidden: () => hidden,
        whenVisible: () =>
          hidden ? new Promise<void>((resolve) => visibleWaiters.push(resolve)) : Promise.resolve(),
        log: (message) => post({ type: 'log', message }),
      },
    );
    post({ type: 'done', buffer, meta }, [buffer]);
  } finally {
    req.avatar?.close();
  }
}

scope.onmessage = (ev) => {
  if (answerTierProbe(ev.data, (m) => scope.postMessage(m))) return;
  const req = ev.data as WorkerRequest | null;
  if (!req || typeof req !== 'object') return;
  if (req.type === 'cancel') {
    controller.abort();
    return;
  }
  if (req.type === 'visibility') {
    hidden = req.hidden;
    if (!hidden) {
      const waiters = visibleWaiters;
      visibleWaiters = [];
      for (const w of waiters) w();
    }
    return;
  }
  if (req.type !== 'export' || started) return;
  started = true;
  runExport(req).catch((e: unknown) =>
    post({
      type: 'failed',
      code: e instanceof ExportError ? e.code : 'encode-failed',
      message: e instanceof Error ? e.message : String(e),
    }),
  );
};
