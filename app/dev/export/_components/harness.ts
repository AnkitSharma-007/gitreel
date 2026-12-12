/**
 * `window.__gitreelExport`: the scripting API of the export harness page (e.g. from the
 * DevTools console). Dev page only.
 */
import type { Ratio, Tone } from '@/core/types';
import type { Tier } from '@/render/types';
import type { Mp4Verdict } from '@/video/mp4-inspect';
import type {
  Capabilities,
  ExportDiagnostics,
  ExportErrorCode,
  ExportProgress,
  ExportRestart,
  CodecRung,
  RungId,
} from '@/video/types';

export interface ExportRunOptions {
  ratio?: Ratio;
  tone?: Tone;
  audio?: boolean;
  worker?: boolean;
  rung?: RungId;
  tier?: Tier;
  failEncoderAt?: number;
  loseContextAt?: number;
  /** Cancel once progress reaches this value (0..1) during `encoding`. */
  cancelAt?: number;
}

export interface ProgressSummary {
  events: number;
  phases: ExportProgress['phase'][];
  /** Encoding events per second (last attempt). */
  encodingHz: number;
  /** Longest gap between two encoding events (last attempt), ms. */
  maxGapMs: number;
  /** Progress never decreased within an attempt. */
  monotonic: boolean;
  sawRetrying: boolean;
  maxSceneIndex: number;
}

export interface ExportRunSummary {
  ok: boolean;
  error?: { code: ExportErrorCode; message: string };
  result?: {
    url: string;
    name: string;
    bytes: number;
    rung: CodecRung;
    hasAudio: boolean;
    ms: number;
    tier: string;
    path: 'worker' | 'main';
    frames: number;
    duration: number;
    restarts: readonly ExportRestart[];
    diagnostics: ExportDiagnostics;
  };
  verdict?: Pick<Mp4Verdict, 'ok' | 'checks'>;
  progress: ProgressSummary;
  log: string[];
}

export interface CardsSummary {
  count: number;
  sizes: [number, number][];
  names: string[];
  types: string[];
  ms: number;
  tier: string;
}

export interface ExportHarness {
  ready: boolean;
  caps(): Promise<Capabilities>;
  run(opts?: ExportRunOptions): Promise<ExportRunSummary>;
  cards(): Promise<CardsSummary>;
  /** Whether `fetch(url)` still succeeds (object URL alive). */
  urlAlive(url: string): Promise<boolean>;
  last: ExportRunSummary | null;
}

declare global {
  interface Window {
    __gitreelExport?: ExportHarness;
  }
}
