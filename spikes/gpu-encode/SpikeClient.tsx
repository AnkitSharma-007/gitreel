'use client';

// /dev/spike UI: run the GPU → H.264 spike in a worker or on the main thread, then
// download/share the MP4 (two-step: generate first, share synchronously on tap).
import { useCallback, useEffect, useRef, useState } from 'react';
import { probeCapabilities } from './capabilities';
import { runSpike } from './pipeline';
import {
  type Capabilities,
  type RunEnv,
  type SpikeAssets,
  type SpikeMetrics,
  type SpikeOptions,
  type WorkerResponse,
} from './types';

const TONE_URL = new URL('./assets/tone-3s.m4a', import.meta.url);
const LOTTIE_WASM_URL = new URL(
  '../../node_modules/@lottiefiles/dotlottie-web/dist/dotlottie-player.wasm',
  import.meta.url,
);

function resolveAssets(): SpikeAssets {
  const origin = window.location.origin;
  return {
    toneUrl: new URL(TONE_URL.href, origin).href,
    lottieWasmUrl: new URL(LOTTIE_WASM_URL.href, origin).href,
    fonts: [
      { family: 'Bricolage', url: `${origin}/fonts/BricolageGrotesque-ExtraBold.woff2`, weight: '800' },
      { family: 'Geist Mono', url: `${origin}/fonts/GeistMono-Medium.woff2`, weight: '500' },
    ],
  };
}

interface RunResult {
  file: File;
  url: string;
  metrics: SpikeMetrics;
}

interface Report {
  page: { userAgent: string; isSecureContext: boolean; crossOriginIsolated: boolean };
  mainCaps: Capabilities | null;
  workerCaps: Capabilities | null;
  runs: (SpikeMetrics | { failed: string; env: RunEnv; metrics: SpikeMetrics | null })[];
}

export default function SpikeClient() {
  const [force720, setForce720] = useState(false);
  const [loseContext, setLoseContext] = useState(false);
  const [busy, setBusy] = useState<RunEnv | null>(null);
  const [progress, setProgress] = useState<{ value: number; phase: string } | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [result, setResult] = useState<RunResult | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [copied, setCopied] = useState(false);
  const urlRef = useRef<string | null>(null);

  const log = useCallback((m: string) => {
    const line = `${(performance.now() / 1000).toFixed(2)}s ${m}`;
    setLogs((prev) => [...prev.slice(-200), line]);
  }, []);

  useEffect(() => {
    // Probe both scopes once on mount (external systems: worker + GL).
    const mainCaps = probeCapabilities('main');
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const base: Report = {
      page: {
        userAgent: navigator.userAgent,
        isSecureContext: window.isSecureContext,
        crossOriginIsolated: window.crossOriginIsolated,
      },
      mainCaps,
      workerCaps: null,
      runs: [],
    };
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      if (ev.data.type === 'probe') {
        const workerCaps = ev.data.capabilities;
        setReport((r) => ({ ...(r ?? base), workerCaps }));
        worker.terminate();
      }
    };
    worker.onerror = (ev) => {
      setReport((r) => ({ ...(r ?? base), workerCaps: null }));
      setLogs((prev) => [...prev, `worker probe failed: ${ev.message}`]);
    };
    worker.postMessage({ type: 'probe' });
    // If the worker never answers (e.g. module workers unsupported), still show main caps.
    const fallback = setTimeout(() => setReport((r) => r ?? base), 3000);
    return () => {
      clearTimeout(fallback);
      worker.terminate();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  const finish = useCallback(
    (env: RunEnv, buffer: ArrayBuffer | null, metrics: SpikeMetrics | null, error?: string) => {
      setBusy(null);
      setReport((r) =>
        r
          ? {
              ...r,
              runs: [
                ...r.runs,
                error || !metrics ? { failed: error ?? 'unknown', env, metrics } : metrics,
              ],
            }
          : r,
      );
      if (!buffer || !metrics) return;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current); // keep one export in memory
      const file = new File([buffer], `gitreel-spike-${env}-${metrics.chosenRung?.height ?? 0}p.mp4`, {
        type: 'video/mp4',
      });
      const url = URL.createObjectURL(file);
      urlRef.current = url;
      setResult({ file, url, metrics });
    },
    [],
  );

  const run = useCallback(
    (env: RunEnv) => {
      const options: SpikeOptions = {
        force720Baseline: force720,
        loseContextAtFrame: loseContext ? 45 : null,
      };
      const assets = resolveAssets();
      setBusy(env);
      setProgress({ value: 0, phase: 'starting' });
      setCopied(false);
      log(`run ${env} ${JSON.stringify(options)}`);
      const t0 = performance.now();
      if (env === 'worker') {
        const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
          const msg = ev.data;
          if (msg.type === 'log') log(`[worker] ${msg.message}`);
          else if (msg.type === 'progress') setProgress({ value: msg.value, phase: msg.phase });
          else if (msg.type === 'done') {
            log(`done in ${Math.round(performance.now() - t0)} ms (incl. worker boot)`);
            worker.terminate();
            finish(env, msg.buffer, msg.metrics);
          } else if (msg.type === 'failed') {
            log(`FAILED: ${msg.error}`);
            worker.terminate();
            finish(env, null, msg.metrics, msg.error);
          }
        };
        worker.onerror = (ev) => {
          log(`worker error: ${ev.message}`);
          worker.terminate();
          finish(env, null, null, `worker error: ${ev.message}`);
        };
        worker.postMessage({ type: 'run', options, assets });
      } else {
        const makeCanvas = (w: number, h: number) => {
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          return c;
        };
        runSpike('main', makeCanvas, options, assets, {
          log: (m) => log(`[main] ${m}`),
          progress: (value, phase) => setProgress({ value, phase }),
        }).then(
          ({ buffer, metrics }) => {
            log(`done in ${Math.round(performance.now() - t0)} ms`);
            finish(env, buffer, metrics);
          },
          (e: unknown) => {
            const error = e instanceof Error ? e.message : String(e);
            log(`FAILED: ${error}`);
            finish(env, null, (e as { metrics?: SpikeMetrics }).metrics ?? null, error);
          },
        );
      }
    },
    [force720, loseContext, finish, log],
  );

  // Synchronous handlers: no await before share()/click(), so the user gesture is kept.
  const download = () => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = result.url;
    a.download = result.file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  const share = () => {
    if (!result) return;
    const data = { files: [result.file], title: 'GitReel spike' };
    if (!navigator.canShare?.(data)) {
      log('navigator.canShare(files) is false here; use Download');
      return;
    }
    navigator.share(data).then(
      () => log('shared'),
      (e: unknown) => log(`share failed/cancelled: ${String(e)}`),
    );
  };

  const json = report ? JSON.stringify(report, null, 2) : '';
  const copy = () => {
    navigator.clipboard?.writeText(json).then(
      () => setCopied(true),
      () => log('clipboard write failed; select the JSON below manually'),
    );
  };

  const btn =
    'rounded-lg bg-white/10 px-4 py-3 text-sm font-medium hover:bg-white/20 disabled:opacity-40';
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-4 font-sans text-white">
      <h1 className="font-display text-3xl">GPU → H.264 spike</h1>
      <p className="text-sm text-white/60">
        Dev-only. Renders 3 s at 30 fps (three.js + dotLottie + 2D text, one post pass), encodes with
        VideoEncoder and muxes MP4 + pre-encoded AAC with mediabunny.
      </p>
      <div className="flex flex-wrap gap-3">
        <button className={btn} disabled={busy !== null} onClick={() => run('worker')}>
          Run in worker
        </button>
        <button className={btn} disabled={busy !== null} onClick={() => run('main')}>
          Run on main thread
        </button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={force720} onChange={(e) => setForce720(e.target.checked)} />
          Force 720p Baseline
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={loseContext}
            onChange={(e) => setLoseContext(e.target.checked)}
          />
          Lose GL context at frame 45
        </label>
      </div>
      {progress && (
        <p className="font-mono text-sm" data-testid="progress">
          {busy ? `${busy}: ` : ''}
          {progress.phase} {Math.round(progress.value * 100)}%
        </p>
      )}
      {result && (
        <section className="space-y-3" data-testid="result">
          <div className="flex flex-wrap gap-3">
            <button className={btn} onClick={download}>
              Download
            </button>
            <button className={btn} onClick={share}>
              Share
            </button>
          </div>
          <p className="font-mono text-xs text-white/70">
            {result.file.name} · {(result.file.size / 1024).toFixed(0)} KB · rung{' '}
            {result.metrics.chosenRung?.rung} {result.metrics.chosenRung?.codec} ·{' '}
            {result.metrics.totalMs} ms · audio {String(result.metrics.hasAudio)}
          </p>
          <video
            key={result.url}
            src={result.url}
            controls
            playsInline
            className="h-[480px] w-[270px] rounded-lg bg-black"
          />
        </section>
      )}
      <section className="space-y-2">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold">Report JSON</h2>
          <button className={btn} onClick={copy} disabled={!report}>
            {copied ? 'Copied' : 'Copy JSON'}
          </button>
        </div>
        <textarea
          readOnly
          value={json}
          data-testid="report"
          className="h-80 w-full rounded-lg bg-black/60 p-3 font-mono text-xs"
        />
      </section>
      <section>
        <h2 className="text-lg font-semibold">Log</h2>
        <pre className="max-h-64 overflow-auto rounded-lg bg-black/60 p-3 font-mono text-xs" data-testid="log">
          {logs.join('\n')}
        </pre>
      </section>
    </main>
  );
}
