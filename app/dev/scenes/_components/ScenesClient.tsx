'use client';

import { useEffect, useRef, useState } from 'react';

import type { Ratio, Tone, WrappedStats } from '@/core/types';
import {
  detectTier,
  loadAvatar,
  loadFonts,
  timelineVariant,
  type RenderTier,
  type TierDecision,
} from '@/render';
import { DURATION, FPS, SCENES, frameAt, locate } from '@/render/timeline';

import { newSceneWorker, ScenesController, type InitialTime } from './controller';

type TierChoice = 'auto' | RenderTier;

export interface ScenesClientProps {
  fixtures: string[];
  fixture: string;
  now: string;
  stats: WrappedStats | null;
  error: string | null;
  /** Raw query parameters (read on the server, so the first render matches). */
  query: Record<string, string | undefined>;
}

interface Settings {
  ratio: Ratio;
  tone: Tone;
  tier: TierChoice;
  capture: boolean;
  /** `?scenes=placeholder`: render the P08 placeholders even after real scenes land. */
  placeholders: boolean;
  /** `?scenes=dev-layers`: P10's GPU layer demo. */
  demo: boolean;
  overlay: boolean;
  speed: number;
  source: 'fixture' | 'api';
  time: InitialTime;
}

function parseSettings(q: Record<string, string | undefined>): Settings {
  const tier = (q.tier ?? '').toUpperCase();
  const t = q.t != null && q.t !== '' && Number.isFinite(Number(q.t)) ? Number(q.t) : null;
  return {
    ratio: q.ratio === '16:9' || q.ratio === '16x9' ? '16:9' : '9:16',
    tone: q.tone === 'roast' ? 'roast' : 'clean',
    tier: tier === 'A' || tier === 'B' || tier === 'C' ? tier : tier === 'LITE' ? 'C' : 'auto',
    capture: q.capture === '1',
    placeholders: q.scenes === 'placeholder',
    demo: q.scenes === 'dev-layers',
    overlay: q.overlay === '1',
    speed: Number(q.speed) > 0 ? Number(q.speed) : 1,
    source: q.source === 'api' ? 'api' : 'fixture',
    time: { t, scene: q.scene ?? null, hero: q.hero === '1' },
  };
}

const snap = (t: number) => frameAt(t) / FPS;

export default function ScenesClient({
  fixtures,
  fixture,
  now,
  stats: fixtureStats,
  error,
  query,
}: ScenesClientProps) {
  const [initial] = useState(() => parseSettings(query));
  const [controller] = useState(() => new ScenesController(initial.time));
  const [ratio, setRatio] = useState<Ratio>(initial.ratio);
  const [tone, setTone] = useState<Tone>(initial.tone);
  const [tierChoice, setTierChoice] = useState<TierChoice>(initial.tier);
  const [overlay, setOverlay] = useState(initial.overlay);
  const [source, setSource] = useState(initial.source);
  const [speed, setSpeed] = useState(initial.speed);
  const [api, setApi] = useState<{ stats: WrappedStats | null; error: string | null }>({
    stats: null,
    error: null,
  });
  const [fontsReady, setFontsReady] = useState<boolean | null>(null);
  const [avatar, setAvatar] = useState<{ login: string; bitmap: ImageBitmap | null } | null>(null);
  const [decision, setDecision] = useState<TierDecision | null>(null);
  const [compTier, setCompTier] = useState<RenderTier | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const hudRef = useRef<HTMLPreElement>(null);

  const stats = source === 'api' ? api.stats : fixtureStats;
  const login = stats?.profile.login ?? null;
  const variant = stats?.flags.lowActivity ? 'low' : 'full';
  const tlVariant = timelineVariant(variant);
  const duration = DURATION[tlVariant];
  const windows = SCENES[tlVariant];
  const requestedTier: RenderTier | null =
    tierChoice === 'auto' ? (decision?.render ?? null) : tierChoice;
  const avatarBitmap = avatar && avatar.login === login ? avatar.bitmap : undefined;

  useEffect(() => {
    controller.attach(canvasRef.current!, overlayRef.current!, hudRef.current!);
    controller.on({ time: setT, playing: setPlaying, tier: setCompTier });
    return () => controller.dispose();
  }, [controller]);

  useEffect(() => {
    let live = true;
    loadFonts().then((ok) => live && setFontsReady(ok));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!login) return;
    let live = true;
    loadAvatar(login).then((bitmap) => live && setAvatar({ login, bitmap }));
    return () => {
      live = false;
    };
  }, [login]);

  useEffect(() => {
    if (tierChoice !== 'auto' || decision) return;
    let live = true;
    detectTier({ search: window.location.search, createWorker: newSceneWorker }).then(
      (d) => live && setDecision(d),
    );
    return () => {
      live = false;
    };
  }, [tierChoice, decision]);

  useEffect(() => {
    if (source !== 'api') return;
    let live = true;
    fetch(`/api/wrapped/${fixture}`)
      .then(
        (r) => r.json() as Promise<{ ok: boolean; stats?: WrappedStats; error?: { code: string } }>,
      )
      .then((body) => {
        if (live)
          setApi(
            body.ok && body.stats
              ? { stats: body.stats, error: null }
              : { stats: null, error: body.error?.code ?? 'error' },
          );
      })
      .catch((e: unknown) => live && setApi({ stats: null, error: String(e) }));
    return () => {
      live = false;
    };
  }, [source, fixture]);

  useEffect(() => {
    if (!stats || fontsReady === null || avatarBitmap === undefined || !requestedTier) return;
    void controller.configure({
      fixture,
      stats,
      tone,
      ratio,
      tier: requestedTier,
      fontsReady,
      avatar: avatarBitmap,
      capture: initial.capture,
      placeholders: initial.placeholders,
      demo: initial.demo,
    });
  }, [
    controller,
    fixture,
    stats,
    tone,
    ratio,
    requestedTier,
    fontsReady,
    avatarBitmap,
    initial.capture,
    initial.placeholders,
    initial.demo,
  ]);

  useEffect(() => controller.setOverlay(overlay), [controller, overlay]);
  useEffect(() => controller.setSpeed(speed), [controller, speed]);

  // URL sync without navigation.
  useEffect(() => {
    if (initial.capture) return;
    const sp = new URLSearchParams(window.location.search);
    sp.set('fixture', fixture);
    sp.set('ratio', ratio);
    sp.set('tone', tone);
    if (tierChoice === 'auto') sp.delete('tier');
    else sp.set('tier', tierChoice);
    sp.set('t', snap(t).toFixed(3));
    sp.delete('scene');
    sp.delete('hero');
    if (overlay) sp.set('overlay', '1');
    else sp.delete('overlay');
    if (source === 'api') sp.set('source', 'api');
    else sp.delete('source');
    window.history.replaceState(null, '', `${window.location.pathname}?${sp.toString()}`);
  }, [fixture, ratio, tone, tierChoice, t, overlay, source, initial.capture]);

  const shownError = error ?? (source === 'api' ? api.error : null);
  const aspect = ratio === '9:16' ? '9 / 16' : '16 / 9';

  if (initial.capture) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-black">
        {shownError ? <p className="text-red-400">error: {shownError}</p> : null}
        <canvas
          ref={canvasRef}
          data-testid="scene-canvas"
          style={{ aspectRatio: aspect, maxHeight: '100dvh', maxWidth: '100vw' }}
        />
        <canvas ref={overlayRef} className="hidden" />
        <pre ref={hudRef} className="hidden" />
      </main>
    );
  }

  const btn = 'rounded border border-ink-700 px-2 py-1 text-xs hover:bg-ink-900';
  const on = 'bg-ultraviolet text-paper border-ultraviolet';
  const sceneIndex = locate(t, tlVariant).sceneIndex;

  return (
    <main className="flex min-h-dvh flex-col gap-3 p-4 text-paper lg:flex-row">
      <section className="relative flex flex-1 items-center justify-center">
        <div
          className="relative"
          style={{
            aspectRatio: aspect,
            height: ratio === '9:16' ? '82dvh' : 'auto',
            width: ratio === '16:9' ? 'min(100%, 1100px)' : 'auto',
          }}
        >
          <canvas
            ref={canvasRef}
            data-testid="scene-canvas"
            className="absolute inset-0 h-full w-full rounded-lg"
          />
          <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />
        </div>
      </section>

      <aside className="flex w-full flex-col gap-3 text-sm lg:w-96">
        <h1 className="font-display text-xl font-bold">/dev/scenes</h1>
        {shownError ? <p className="text-red-400">error: {shownError}</p> : null}

        <label className="flex items-center gap-2">
          fixture
          <select
            className="flex-1 rounded bg-ink-900 px-2 py-1"
            value={fixture}
            onChange={(e) => {
              const sp = new URLSearchParams(window.location.search);
              sp.set('fixture', e.target.value);
              sp.set('t', '0');
              window.location.search = sp.toString();
            }}
          >
            {fixtures.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-paper-64">
          now: {now} · source: {source} ·{' '}
          {stats ? `${stats.profile.login}, ${variant} (${duration} s)` : '—'}
        </p>

        <div className="flex flex-wrap gap-1">
          {(['9:16', '16:9'] as const).map((r) => (
            <button
              key={r}
              className={`${btn} ${ratio === r ? on : ''}`}
              onClick={() => setRatio(r)}
            >
              {r}
            </button>
          ))}
          {(['clean', 'roast'] as const).map((x) => (
            <button key={x} className={`${btn} ${tone === x ? on : ''}`} onClick={() => setTone(x)}>
              {x}
            </button>
          ))}
          {(['auto', 'A', 'B', 'C'] as const).map((x) => (
            <button
              key={x}
              className={`${btn} ${tierChoice === x ? on : ''}`}
              onClick={() => setTierChoice(x)}
            >
              tier {x}
            </button>
          ))}
          {(['fixture', 'api'] as const).map((x) => (
            <button
              key={x}
              className={`${btn} ${source === x ? on : ''}`}
              onClick={() => setSource(x)}
            >
              {x}
            </button>
          ))}
        </div>
        <p className="text-xs text-paper-64">
          tier: requested {requestedTier ?? '…'} → rendering {compTier ?? '…'}
          {decision ? ` · detected ${decision.tier} (${decision.reasons.join('; ')})` : ''}
        </p>

        <div className="flex flex-wrap gap-1">
          {windows.map((w) => (
            <button
              key={w.id}
              className={`${btn} ${sceneIndex === w.index ? on : ''}`}
              onClick={() => controller.setTime(w.start)}
            >
              {w.id}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button className={btn} onClick={() => controller.setTime(snap(t) - 1 / FPS)}>
            ◀ frame
          </button>
          <button className={`${btn} ${playing ? on : ''}`} onClick={() => controller.togglePlay()}>
            {playing ? 'pause' : 'play'}
          </button>
          <button className={btn} onClick={() => controller.setTime(snap(t) + 1 / FPS)}>
            frame ▶
          </button>
          <select
            className="rounded bg-ink-900 px-1 py-1 text-xs"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            {[0.25, 0.5, 1, 2, 4].map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </div>
        <input
          type="range"
          min={0}
          max={Math.round(duration * FPS)}
          step={1}
          value={frameAt(t)}
          onChange={(e) => {
            controller.pause();
            controller.setTime(Number(e.target.value) / FPS);
          }}
          aria-label="frame"
        />

        <div className="flex flex-wrap gap-1">
          <button className={`${btn} ${overlay ? on : ''}`} onClick={() => setOverlay((o) => !o)}>
            overflow / safe-zone overlay
          </button>
          <button className={btn} onClick={() => void controller.downloadPng()}>
            render {ratio === '9:16' ? '1080×1920' : '1920×1080'} PNG
          </button>
        </div>

        <pre ref={hudRef} className="rounded bg-ink-900 p-2 font-mono text-xs leading-5" />
        <p className="text-xs text-paper-64">
          fonts: {fontsReady === null ? '…' : fontsReady ? 'loaded' : 'fallback'} · avatar:{' '}
          {avatarBitmap ? 'ok' : avatarBitmap === null ? 'none' : '…'}
        </p>
      </aside>
    </main>
  );
}
