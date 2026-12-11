'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { Ratio, Tone, WrappedStats } from '@/core/types';
import type { Tier } from '@/render/types';
import { isRungId } from '@/video/codec-ladder';
import {
  detectCapabilities,
  parseExportFlags,
  resetCapabilities,
  startExport,
} from '@/video/export-client';
import { renderPngCards, revokePngCards } from '@/video/png-fallback';
import {
  ExportError,
  type Capabilities,
  type ExportDebugFlags,
  type ExportHandle,
  type ExportProgress,
  type ExportResult,
  type RungId,
} from '@/video/types';

import type { CardsSummary, ExportRunOptions, ExportRunSummary, ProgressSummary } from './harness';

export interface ExportHarnessProps {
  fixtures: string[];
  fixture: string;
  stats: WrappedStats | null;
  error: string | null;
  query: Record<string, string>;
}

interface Settings {
  ratio: Ratio;
  tone: Tone;
  audio: boolean;
  worker: 'auto' | 'on' | 'off';
  rung: 'auto' | RungId;
  tier: 'auto' | Tier;
  failEncoderAt: string;
  loseContextAt: string;
}

function initialSettings(q: Record<string, string>): Settings {
  const flags = parseExportFlags(new URLSearchParams(q));
  return {
    ratio: q.ratio === '16:9' || q.ratio === '16x9' ? '16:9' : '9:16',
    tone: q.tone === 'roast' ? 'roast' : 'clean',
    audio: q.audio !== '0',
    worker: flags.worker === false ? 'off' : flags.worker === true ? 'on' : 'auto',
    rung: flags.rung ?? 'auto',
    tier: flags.tier ?? 'auto',
    failEncoderAt: flags.failEncoderAt != null ? String(flags.failEncoderAt) : '',
    loseContextAt: flags.loseContextAt != null ? String(flags.loseContextAt) : '',
  };
}

function toDebug(s: Settings): ExportDebugFlags {
  const d: ExportDebugFlags = {};
  if (s.worker !== 'auto') d.worker = s.worker === 'on';
  if (s.rung !== 'auto') d.rung = s.rung;
  if (s.tier !== 'auto') d.tier = s.tier;
  const fail = Number(s.failEncoderAt);
  if (s.failEncoderAt !== '' && Number.isInteger(fail) && fail >= 0) d.failEncoderAt = fail;
  const lose = Number(s.loseContextAt);
  if (s.loseContextAt !== '' && Number.isInteger(lose) && lose >= 0) d.loseContextAt = lose;
  return d;
}

function summarize(events: { at: number; p: ExportProgress }[]): ProgressSummary {
  const phases: ExportProgress['phase'][] = [];
  for (const e of events) if (phases[phases.length - 1] !== e.p.phase) phases.push(e.p.phase);
  const lastAttempt = events.reduce((m, e) => Math.max(m, e.p.attempt), 0);
  const enc = events.filter((e) => e.p.phase === 'encoding' && e.p.attempt === lastAttempt);
  let maxGap = 0;
  for (let i = 1; i < enc.length; i++) maxGap = Math.max(maxGap, enc[i]!.at - enc[i - 1]!.at);
  const span = enc.length > 1 ? enc[enc.length - 1]!.at - enc[0]!.at : 0;
  let monotonic = true;
  for (let i = 1; i < events.length; i++) {
    const a = events[i - 1]!.p;
    const b = events[i]!.p;
    if (b.attempt === a.attempt && b.progress < a.progress) monotonic = false;
  }
  return {
    events: events.length,
    phases,
    encodingHz: span > 0 ? Math.round(((enc.length - 1) * 1000 * 10) / span) / 10 : 0,
    maxGapMs: Math.round(maxGap),
    monotonic,
    sawRetrying: events.some((e) => e.p.phase === 'retrying'),
    maxSceneIndex: events.reduce((m, e) => Math.max(m, e.p.sceneIndex), 0),
  };
}

const PHASE_LABEL: Record<ExportProgress['phase'], string> = {
  preparing: 'Preparing',
  encoding: 'Rendering',
  finalizing: 'Finalizing',
  retrying: 'Optimizing for your device…',
  done: 'Done',
};

export default function ExportHarness({
  fixtures,
  fixture,
  stats,
  error,
  query,
}: ExportHarnessProps) {
  const [settings, setSettings] = useState<Settings>(() => initialSettings(query));
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [summary, setSummary] = useState<ExportRunSummary | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [cards, setCards] = useState<CardsSummary | null>(null);
  const handleRef = useRef<ExportHandle | null>(null);
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) =>
    setSettings((s) => ({ ...s, [k]: v }));

  const run = useCallback(
    async (opts: ExportRunOptions = {}): Promise<ExportRunSummary> => {
      if (!stats) throw new Error(error ?? 'no stats');
      const s = settingsRef.current;
      const debug: ExportDebugFlags = { ...toDebug(s) };
      if (opts.worker !== undefined) debug.worker = opts.worker;
      if (opts.rung !== undefined) debug.rung = opts.rung;
      if (opts.tier !== undefined) debug.tier = opts.tier;
      if (opts.failEncoderAt !== undefined) debug.failEncoderAt = opts.failEncoderAt;
      if (opts.loseContextAt !== undefined) debug.loseContextAt = opts.loseContextAt;
      const lines: string[] = [];
      const events: { at: number; p: ExportProgress }[] = [];
      setRunning(true);
      setLog([]);
      setSummary(null);
      setResult(null);
      const handle = startExport(
        {
          stats,
          tone: opts.tone ?? s.tone,
          ratio: opts.ratio ?? s.ratio,
          withAudio: opts.audio ?? s.audio,
        },
        {
          debug,
          onLog: (m) => {
            lines.push(m);
            setLog((l) => [...l, m]);
          },
        },
      );
      handleRef.current = handle;
      handle.progress$.subscribe((p) => {
        events.push({ at: performance.now(), p });
        setProgress(p);
        if (opts.cancelAt != null && p.phase === 'encoding' && p.progress >= opts.cancelAt)
          handle.cancel();
      });
      let out: ExportRunSummary;
      try {
        const r = await handle.result;
        setResult(r);
        const { verifyMp4 } = await import('@/video/mp4-inspect');
        const verdict = await verifyMp4(await r.file.arrayBuffer(), {
          ratio: r.ratio,
          duration: r.duration,
          audio: r.hasAudio,
        });
        out = {
          ok: true,
          result: {
            url: r.url,
            name: r.file.name,
            bytes: r.bytes,
            rung: r.rung,
            hasAudio: r.hasAudio,
            ms: r.ms,
            tier: r.tier,
            path: r.path,
            frames: r.frames,
            duration: r.duration,
            restarts: r.restarts,
            diagnostics: r.diagnostics,
          },
          verdict: { ok: verdict.ok, checks: verdict.checks },
          progress: summarize(events),
          log: lines,
        };
      } catch (e) {
        const err =
          e instanceof ExportError
            ? { code: e.code, message: e.message }
            : {
                code: 'encode-failed' as const,
                message: e instanceof Error ? e.message : String(e),
              };
        out = { ok: false, error: err, progress: summarize(events), log: lines };
      } finally {
        handleRef.current = null;
        setRunning(false);
      }
      setSummary(out);
      if (window.__gitreelExport) window.__gitreelExport.last = out;
      return out;
    },
    [stats, error],
  );

  const runCards = useCallback(async (): Promise<CardsSummary> => {
    if (!stats) throw new Error(error ?? 'no stats');
    const s = settingsRef.current;
    const res = await renderPngCards(
      { stats, tone: s.tone, ratio: '9:16', withAudio: false },
      s.tier !== 'auto' && s.tier !== 'D' ? { tier: s.tier } : {},
    );
    try {
      const sizes: [number, number][] = [];
      for (const c of res.cards) {
        const bmp = await createImageBitmap(c.file);
        sizes.push([bmp.width, bmp.height]);
        bmp.close();
      }
      const out: CardsSummary = {
        count: res.cards.length,
        sizes,
        names: res.cards.map((c) => c.file.name),
        types: res.cards.map((c) => c.file.type),
        ms: res.ms,
        tier: res.tier,
      };
      setCards(out);
      return out;
    } finally {
      revokePngCards(res);
    }
  }, [stats, error]);

  useEffect(() => {
    // Test flag: pretend this browser has no WebCodecs (→ PNG cards).
    if (query.noWebCodecs === '1') {
      const w = window as unknown as Record<string, unknown>;
      delete w.VideoEncoder;
      delete w.VideoFrame;
    }
    resetCapabilities();
    let alive = true;
    const capsP = detectCapabilities();
    capsP.then((c) => alive && setCaps(c)).catch(() => undefined);
    window.__gitreelExport = {
      ready: false,
      caps: () => detectCapabilities(),
      run,
      cards: runCards,
      urlAlive: async (url) => {
        try {
          const r = await fetch(url);
          await r.arrayBuffer();
          return r.ok;
        } catch {
          return false;
        }
      },
      last: null,
    };
    capsP.finally(() => {
      if (window.__gitreelExport) window.__gitreelExport.ready = true;
    });
    return () => {
      alive = false;
      handleRef.current?.cancel();
      delete window.__gitreelExport;
    };
  }, [query.noWebCodecs, run, runCards]);

  if (!stats)
    return <main className="p-6 font-mono text-sm text-red-400">Fixture failed: {error}</main>;

  const pct = Math.round((progress?.progress ?? 0) * 100);
  const fixtureHref = (f: string) => {
    const sp = new URLSearchParams(query);
    sp.set('fixture', f);
    return `/dev/export?${sp.toString()}`;
  };

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4 font-mono text-xs text-neutral-200">
      <h1 className="text-base font-semibold">Export harness · {fixture}</h1>

      <section className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          fixture
          <select
            className="bg-neutral-900 p-1"
            value={fixture}
            onChange={(e) => (window.location.href = fixtureHref(e.target.value))}
          >
            {fixtures.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          ratio
          <select
            className="bg-neutral-900 p-1"
            value={settings.ratio}
            onChange={(e) => set('ratio', e.target.value as Ratio)}
          >
            <option>9:16</option>
            <option>16:9</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          tone
          <select
            className="bg-neutral-900 p-1"
            value={settings.tone}
            onChange={(e) => set('tone', e.target.value as Tone)}
          >
            <option>clean</option>
            <option>roast</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={settings.audio}
            onChange={(e) => set('audio', e.target.checked)}
          />
          music
        </label>
        <label className="flex flex-col gap-1">
          worker
          <select
            className="bg-neutral-900 p-1"
            value={settings.worker}
            onChange={(e) => set('worker', e.target.value as Settings['worker'])}
          >
            <option value="auto">auto</option>
            <option value="on">worker</option>
            <option value="off">main (?worker=0)</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          rung
          <select
            className="bg-neutral-900 p-1"
            value={String(settings.rung)}
            onChange={(e) => {
              const n = Number(e.target.value);
              set('rung', isRungId(n) ? n : 'auto');
            }}
          >
            <option value="auto">auto</option>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          tier
          <select
            className="bg-neutral-900 p-1"
            value={settings.tier}
            onChange={(e) => set('tier', e.target.value as Settings['tier'])}
          >
            {['auto', 'A', 'B', 'C', 'D'].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          failEncoderAt
          <input
            className="w-20 bg-neutral-900 p-1"
            value={settings.failEncoderAt}
            onChange={(e) => set('failEncoderAt', e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          loseContextAt
          <input
            className="w-20 bg-neutral-900 p-1"
            value={settings.loseContextAt}
            onChange={(e) => set('loseContextAt', e.target.value)}
          />
        </label>
        <button
          className="rounded bg-violet-600 px-3 py-1.5 disabled:opacity-40"
          disabled={running}
          data-testid="run"
          onClick={() => void run()}
        >
          Run export
        </button>
        <button
          className="rounded bg-neutral-700 px-3 py-1.5 disabled:opacity-40"
          disabled={!running}
          data-testid="cancel"
          onClick={() => handleRef.current?.cancel()}
        >
          Cancel
        </button>
        <button
          className="rounded bg-neutral-700 px-3 py-1.5 disabled:opacity-40"
          disabled={running}
          data-testid="cards"
          onClick={() => void runCards()}
        >
          PNG cards
        </button>
      </section>

      <section>
        <div className="h-2 w-full overflow-hidden rounded bg-neutral-800">
          <div className="h-full bg-violet-500 transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-1" data-testid="progress">
          {progress
            ? `${PHASE_LABEL[progress.phase]} · ${pct}% · scene ${progress.sceneIndex + 1}/${progress.sceneCount} · frame ${progress.frame}/${progress.frames} · attempt ${progress.attempt}`
            : 'idle'}
        </p>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section>
          <h2 className="mb-1 font-semibold">Capabilities</h2>
          <pre className="max-h-80 overflow-auto bg-neutral-900 p-2" data-testid="caps">
            {caps ? JSON.stringify(caps, null, 2) : 'detecting…'}
          </pre>
        </section>
        <section>
          <h2 className="mb-1 font-semibold">Log</h2>
          <pre className="max-h-80 overflow-auto bg-neutral-900 p-2">{log.join('\n') || '—'}</pre>
        </section>
      </div>

      {summary && (
        <section className="grid gap-4 md:grid-cols-2">
          <div>
            <h2 className="mb-1 font-semibold">
              Result {summary.ok ? '✓' : `✗ ${summary.error?.code}: ${summary.error?.message}`}
            </h2>
            {summary.verdict && (
              <ul className="mb-2 space-y-0.5" data-testid="verdict">
                {summary.verdict.checks.map((c) => (
                  <li key={c.name} className={c.ok ? 'text-emerald-400' : 'text-red-400'}>
                    {c.ok ? '✓' : '✗'} {c.name}: {c.detail}
                  </li>
                ))}
              </ul>
            )}
            <pre className="max-h-96 overflow-auto bg-neutral-900 p-2">
              {JSON.stringify({ ...summary, log: undefined }, null, 2)}
            </pre>
          </div>
          {result && (
            <div className="space-y-2">
              <video
                key={result.url}
                src={result.url}
                className="max-h-[70vh] bg-black"
                controls
                playsInline
                muted
                loop
              />
              <a
                className="inline-block rounded bg-emerald-600 px-3 py-1.5"
                href={result.url}
                download={result.file.name}
                data-testid="download"
              >
                Download {result.file.name} ({(result.bytes / 1048576).toFixed(1)} MB)
              </a>
            </div>
          )}
        </section>
      )}

      {cards && (
        <section>
          <h2 className="mb-1 font-semibold">PNG cards ({cards.count})</h2>
          <pre className="bg-neutral-900 p-2">{JSON.stringify(cards, null, 2)}</pre>
        </section>
      )}
    </main>
  );
}
