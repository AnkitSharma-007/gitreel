/**
 * Export sheet state machine (plan §5.6), pure: no React, no DOM, no client calls.
 * `export-controller.ts` runs the side effects and feeds the actions in.
 *
 *   detecting ──caps──▶ video: idle ──start──▶ progress ──done──▶ ready
 *                 │           ▲                 │  cancel / settings  │ settings
 *                 │           └─────────────────┴─────────────────────┘
 *                 └──▶ cards: loading ──▶ ready | error   (no WebCodecs / H.264)
 */
import type { Ratio, Tone } from '@/core/types';
import { exportFileName } from '@/video/export-client';
import type {
  Capabilities,
  ExportErrorCode,
  ExportPhase,
  ExportProgress,
  ExportResult,
  PngCardsResult,
} from '@/video/types';

export interface ExportSettings {
  ratio: Ratio;
  tone: Tone;
  withAudio: boolean;
}

export type SheetMode = 'detecting' | 'video' | 'cards';

export type VideoStatus =
  | { kind: 'idle' }
  | {
      kind: 'progress';
      job: number;
      phase: ExportPhase;
      /** 0..1, never goes backwards (also across a `retrying` restart). */
      progress: number;
      /** After a restart, until the new attempt catches up with `progress`. */
      behind: boolean;
      /** 1-based. */
      scene: number;
      scenes: number;
    }
  | { kind: 'ready'; job: number; result: ExportResult; fileName: string }
  | { kind: 'error'; job: number; code: ExportErrorCode };

export type CardsStatus =
  | { kind: 'idle' }
  | { kind: 'loading'; job: number }
  | { kind: 'ready'; job: number; result: PngCardsResult }
  | { kind: 'error'; job: number };

export interface ExportState {
  login: string;
  mode: SheetMode;
  settings: ExportSettings;
  /** A result existed and a setting changed since: label the button "Generate 16:9". */
  regenerate: boolean;
  video: VideoStatus;
  cards: CardsStatus;
  /** Last job id handed out (video and cards share the counter). */
  job: number;
}

export type ExportAction =
  | { type: 'capabilities'; caps: Pick<Capabilities, 'webcodecs' | 'h264' | 'exportPath'> }
  | { type: 'settings'; patch: Partial<ExportSettings> }
  | { type: 'start' }
  | { type: 'progress'; job: number; progress: ExportProgress }
  | { type: 'done'; job: number; result: ExportResult }
  | { type: 'failed'; job: number; code: ExportErrorCode }
  | { type: 'cancel' }
  /** The engine said "no video here" at export time: switch to PNG cards. */
  | { type: 'use-cards' }
  | { type: 'cards-start' }
  | { type: 'cards-done'; job: number; result: PngCardsResult }
  | { type: 'cards-failed'; job: number }
  | { type: 'reset' };

export const DEFAULT_SETTINGS: Omit<ExportSettings, 'tone'> = Object.freeze({
  ratio: '9:16',
  withAudio: true,
});

export function initialExportState(login: string, tone: Tone): ExportState {
  return {
    login,
    mode: 'detecting',
    settings: { ...DEFAULT_SETTINGS, tone },
    regenerate: false,
    video: { kind: 'idle' },
    cards: { kind: 'idle' },
    job: 0,
  };
}

/** PNG mode when this browser can't encode H.264 video (plan §5.6). */
export function modeFor(caps: Pick<Capabilities, 'webcodecs' | 'h264' | 'exportPath'>): SheetMode {
  const noH264 = caps.h264['9:16'].length === 0 && caps.h264['16:9'].length === 0;
  return !caps.webcodecs || noH264 || caps.exportPath === 'cards' ? 'cards' : 'video';
}

/** `{app}-{year}-{login}-9x16.mp4`: the year comes from `TARGET_YEAR`. */
export function downloadFileName(login: string, ratio: Ratio): string {
  return exportFileName(login, ratio);
}

function sameSettings(a: ExportSettings, patch: Partial<ExportSettings>): boolean {
  return (Object.keys(patch) as (keyof ExportSettings)[]).every((k) => a[k] === patch[k]);
}

export function exportReducer(state: ExportState, action: ExportAction): ExportState {
  switch (action.type) {
    case 'capabilities':
      if (state.mode !== 'detecting') return state;
      return { ...state, mode: modeFor(action.caps) };

    case 'settings': {
      if (sameSettings(state.settings, action.patch)) return state;
      const settings = { ...state.settings, ...action.patch };
      const hadResult = state.video.kind === 'ready' || state.regenerate;
      // Any change drops the result or the running export (the controller revokes /
      // cancels) and returns to the pre-generate state. Cards follow the tone.
      return {
        ...state,
        settings,
        regenerate: hadResult,
        video: { kind: 'idle' },
        cards: settings.tone !== state.settings.tone ? { kind: 'idle' } : state.cards,
      };
    }

    case 'start': {
      if (state.mode !== 'video' || state.video.kind === 'progress') return state;
      const job = state.job + 1;
      return {
        ...state,
        job,
        video: {
          kind: 'progress',
          job,
          phase: 'preparing',
          progress: 0,
          behind: false,
          scene: 1,
          scenes: 0,
        },
      };
    }

    case 'progress': {
      const v = state.video;
      if (v.kind !== 'progress' || v.job !== action.job) return state;
      const p = action.progress;
      const raw = Math.min(1, Math.max(0, p.progress));
      const progress = Math.max(v.progress, raw);
      const behind = p.phase === 'retrying' || (p.attempt > 0 && raw < v.progress);
      const scene = Math.min(p.sceneCount, p.sceneIndex + 1);
      if (
        progress === v.progress &&
        p.phase === v.phase &&
        scene === v.scene &&
        behind === v.behind
      ) {
        return state;
      }
      return {
        ...state,
        video: { ...v, phase: p.phase, progress, behind, scene, scenes: p.sceneCount },
      };
    }

    case 'done': {
      const v = state.video;
      if (v.kind !== 'progress' || v.job !== action.job) return state;
      return {
        ...state,
        regenerate: false,
        video: {
          kind: 'ready',
          job: v.job,
          result: action.result,
          fileName: action.result.file.name || downloadFileName(state.login, state.settings.ratio),
        },
      };
    }

    case 'failed': {
      const v = state.video;
      if (v.kind !== 'progress' || v.job !== action.job) return state;
      if (action.code === 'cancelled') return { ...state, video: { kind: 'idle' } };
      return { ...state, video: { kind: 'error', job: v.job, code: action.code } };
    }

    case 'cancel':
      if (state.video.kind !== 'progress') return state;
      return { ...state, video: { kind: 'idle' } };

    case 'use-cards':
      return { ...state, mode: 'cards', video: { kind: 'idle' } };

    case 'cards-start': {
      if (state.mode !== 'cards' || state.cards.kind === 'loading') return state;
      const job = state.job + 1;
      return { ...state, job, cards: { kind: 'loading', job } };
    }

    case 'cards-done':
      if (state.cards.kind !== 'loading' || state.cards.job !== action.job) return state;
      return { ...state, cards: { kind: 'ready', job: action.job, result: action.result } };

    case 'cards-failed':
      if (state.cards.kind !== 'loading' || state.cards.job !== action.job) return state;
      return { ...state, cards: { kind: 'error', job: action.job } };

    case 'reset':
      return { ...initialExportState(state.login, state.settings.tone), job: state.job };
  }
}

/** The status line under the progress ring. */
export function progressText(
  v: Extract<VideoStatus, { kind: 'progress' }>,
  s: {
    preparing: string;
    finalizing: string;
    retrying: string;
    renderingScene(scene: number, total: number): string;
  },
): string {
  if (v.phase === 'retrying' || v.behind) return s.retrying;
  if (v.phase === 'finalizing' || v.phase === 'done') return s.finalizing;
  if (v.phase === 'preparing' || v.scenes === 0) return s.preparing;
  return s.renderingScene(v.scene, v.scenes);
}
