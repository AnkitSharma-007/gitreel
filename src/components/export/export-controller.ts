/**
 * Runs the export sheet's side effects around the pure `exportReducer`: capability
 * detection, `startExport`, progress, cancel, object-URL revocation and the PNG cards.
 * No React: `useExport` subscribes to it, and the unit tests drive it with a fake client.
 */
import type { WrappedStats } from '@/core/types';
import { renderVariantOf } from '@/render/input';
import {
  isExportError,
  type Capabilities,
  type ExportHandle,
  type ExportJob,
  type ExportResult,
  type PngCardsResult,
} from '@/video/types';
import {
  exportReducer,
  initialExportState,
  type ExportAction,
  type ExportSettings,
  type ExportState,
} from './export-machine';

/** The export engine as the sheet uses it (`@/video/export-client` + `png-fallback`). */
export interface ExportClient {
  detectCapabilities(): Promise<Capabilities>;
  prefetchExportAudio(variant: 'full' | 'low'): Promise<unknown>;
  startExport(job: ExportJob): ExportHandle;
  revokeExport(result: ExportResult | null | undefined): void;
  renderPngCards(job: ExportJob, opts?: { signal?: AbortSignal }): Promise<PngCardsResult>;
  revokePngCards(result: PngCardsResult | null | undefined): void;
}

export interface ExportController {
  getState(): ExportState;
  subscribe(listener: () => void): () => void;
  /** Sheet opened (or re-opened): detect capabilities, warm the music, pre-render cards. */
  open(): void;
  /** Gesture #1 (in PNG mode: retry the cards). */
  generate(): void;
  cancel(): void;
  /** Ratio / tone / music. A change after "ready" revokes the video and returns to idle. */
  setSettings(patch: Partial<ExportSettings>): void;
  /** Sheet closed / unmounted: cancel, revoke everything, reset. `open()` may follow. */
  close(): void;
}

export function createExportController(
  client: ExportClient,
  stats: WrappedStats,
  tone: ExportSettings['tone'],
): ExportController {
  let state = initialExportState(stats.profile.login, tone);
  const listeners = new Set<() => void>();
  let handle: ExportHandle | null = null;
  let unsubscribe: (() => void) | null = null;
  let cardsAbort: AbortController | null = null;
  let session = 0;

  const dispatch = (action: ExportAction) => {
    const next = exportReducer(state, action);
    if (next === state) return;
    state = next;
    for (const l of listeners) l();
  };

  const job = (): ExportJob => ({
    stats,
    tone: state.settings.tone,
    ratio: state.settings.ratio,
    withAudio: state.settings.withAudio,
  });

  /** Stop listening to and cancel the running export, if any. */
  const dropHandle = () => {
    unsubscribe?.();
    unsubscribe = null;
    handle?.cancel();
    handle = null;
  };

  const revokeVideo = () => {
    if (state.video.kind === 'ready') client.revokeExport(state.video.result);
  };

  const dropCards = () => {
    cardsAbort?.abort();
    cardsAbort = null;
    if (state.cards.kind === 'ready') client.revokePngCards(state.cards.result);
  };

  const loadCards = () => {
    dispatch({ type: 'cards-start' });
    if (state.cards.kind !== 'loading') return;
    const id = state.cards.job;
    const abort = new AbortController();
    cardsAbort = abort;
    client
      .renderPngCards({ ...job(), ratio: '9:16', withAudio: false }, { signal: abort.signal })
      .then(
        (result) => {
          if (abort.signal.aborted || state.cards.kind !== 'loading' || state.cards.job !== id) {
            client.revokePngCards(result);
            return;
          }
          dispatch({ type: 'cards-done', job: id, result });
        },
        () => {
          if (!abort.signal.aborted) dispatch({ type: 'cards-failed', job: id });
        },
      );
  };

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    open() {
      const mine = ++session;
      client.detectCapabilities().then(
        (caps) => {
          if (mine !== session) return;
          dispatch({ type: 'capabilities', caps });
          if (state.mode === 'cards') loadCards();
          else void client.prefetchExportAudio(renderVariantOf(stats)).catch(() => undefined);
        },
        () => {
          if (mine !== session) return;
          dispatch({
            type: 'capabilities',
            caps: { webcodecs: false, h264: { '9:16': [], '16:9': [] }, exportPath: 'cards' },
          });
          loadCards();
        },
      );
    },

    generate() {
      if (state.mode === 'cards') {
        if (state.cards.kind === 'error' || state.cards.kind === 'idle') loadCards();
        return;
      }
      if (state.mode !== 'video' || state.video.kind === 'progress') return;
      revokeVideo();
      dispatch({ type: 'start' });
      const started = (state as ExportState).video; // `dispatch` replaced `state`
      if (started.kind !== 'progress') return;
      const id = started.job;
      const h = client.startExport(job());
      handle = h;
      unsubscribe = h.progress$.subscribe((progress) =>
        dispatch({ type: 'progress', job: id, progress }),
      );
      h.result.then(
        (result) => {
          const current = state.video.kind === 'progress' && state.video.job === id;
          if (handle === h) {
            unsubscribe?.();
            unsubscribe = null;
            handle = null;
          }
          if (!current) {
            client.revokeExport(result);
            return;
          }
          dispatch({ type: 'done', job: id, result });
        },
        (e: unknown) => {
          if (handle === h) {
            unsubscribe?.();
            unsubscribe = null;
            handle = null;
          }
          const code = isExportError(e) ? e.code : 'encode-failed';
          if (
            (code === 'no-webcodecs' || code === 'no-h264') &&
            state.video.kind === 'progress' &&
            state.video.job === id
          ) {
            dispatch({ type: 'use-cards' });
            loadCards();
            return;
          }
          dispatch({ type: 'failed', job: id, code });
        },
      );
    },

    cancel() {
      if (state.video.kind !== 'progress') return;
      dropHandle();
      dispatch({ type: 'cancel' });
    },

    setSettings(patch) {
      const before = state;
      const next = exportReducer(state, { type: 'settings', patch });
      if (next === before) return;
      revokeVideo();
      dropHandle();
      const toneChanged = next.settings.tone !== before.settings.tone;
      const reloadCards = toneChanged && before.mode === 'cards';
      if (toneChanged) dropCards();
      dispatch({ type: 'settings', patch });
      if (reloadCards) loadCards();
    },

    close() {
      session++;
      dropHandle();
      revokeVideo();
      dropCards();
      dispatch({ type: 'reset' });
    },
  };
}
