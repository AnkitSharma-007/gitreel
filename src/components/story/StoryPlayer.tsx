'use client';
/**
 * Full-screen tap-through story (plan §5.5): canvas stage + DOM chrome, driven by
 * `useStoryClock` and `useStoryGestures`. What you see is what you export: the stage is
 * the exact 9:16 (or 16:9 preview) composition, and the rest of the screen is a blurred
 * gradient fill.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { TARGET_YEAR } from '@/config/app';
import { copyYearLabel, UI, type SceneCopy } from '@/core/copy';
import type { Ratio, Tone, WrappedStats } from '@/core/types';
import { useCapabilities } from '@/hooks/useCapabilities';
import { useStoryClock, type ClockState } from '@/hooks/useStoryClock';
import { useStoryGestures, type GestureEffect, type KeyEffect } from '@/hooks/useStoryGestures';
import { cn } from '@/lib/cn';
import { formatDay, handle } from '@/lib/format';
import { markOnce, PERF_MARKS, reportFirstFrame } from '@/lib/perf';
import { createPalette, renderVariantOf, timelineVariant, type RenderTier } from '@/render';
import { SCENES } from '@/render/timeline';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Toast } from '@/components/ui/Toast';
import { AudioToggle } from './AudioToggle';
import { BENCHMARK_REASON, StoryEngine } from './engine';
import { ProgressBars, type ProgressBarsHandle } from './ProgressBars';
import { SceneA11yText } from './SceneA11yText';
import {
  AUDIO_SRC,
  audioCommand,
  clockActionFor,
  copyAt,
  isStaleForDisplay,
  readAudioPref,
  renderTime,
  writeAudioPref,
} from './story-model';
import { OpenerFirstFrame, STAGE_LANDSCAPE, STAGE_PORTRAIT, StageBackdrop } from './StorySkeleton';
import { ToneToggle } from './ToneToggle';

export interface StoryPlayerProps {
  stats: WrappedStats;
  tone: Tone;
  /** Copy for `tone` (also drives the `aria-live` mirror). */
  copy: readonly SceneCopy[];
  onToneChange(tone: Tone): void;
  onExit(): void;
  /** "Get video": P15 opens the export sheet. */
  onRequestExport(): void;
  /** Pauses the story while true (e.g. the export sheet is open). */
  suspended?: boolean;
}

const noSubscribe = () => () => {};

/** Space (CSS px) the chrome needs above + below the stage: 2 × 4.5rem, as in 16:9. */
const CHROME_BANDS_PX = 144;

function subscribeResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/**
 * Whether the 9:16 stage (`STAGE_PORTRAIT`: full width on phones, 92dvh tall from `sm`)
 * leaves room for the chrome above and below it, as on most tall phones. Then the chrome
 * sits outside the frame instead of over the scene's own titles.
 */
function portraitHasChromeBands(): boolean {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const stageH = Math.min((w * 16) / 9, (w >= 640 ? 0.92 : 1) * h);
  return h - stageH >= CHROME_BANDS_PX;
}

/**
 * Loads a tone's LUT into the GPU layer's per-tone memo (`loadLutData`), so switching
 * tone later makes no request. Dynamic: `three` is already loaded on GPU tiers.
 */
function warmLut(tone: Tone): void {
  void import('@/render/gpu/lut').then((m) => m.loadLutData(tone)).catch(() => {});
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function StoryPlayer({
  stats,
  tone,
  copy,
  onToneChange,
  onExit,
  onRequestExport,
  suspended = false,
}: StoryPlayerProps) {
  const caps = useCapabilities();
  const variant = timelineVariant(renderVariantOf(stats));
  const login = stats.profile.login;
  const yearLabel = copyYearLabel(stats, TARGET_YEAR);

  const [ratio, setRatio] = useState<Ratio>('9:16');
  const effectiveRatio: Ratio = caps.viewport === 'desktop' ? ratio : '9:16';
  const [canvasKey, setCanvasKey] = useState(0);
  const [forceTier, setForceTier] = useState<RenderTier | null>(null);
  const [ready, setReady] = useState(false);
  const [painted, setPainted] = useState(false);
  const [holding, setHolding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [audioOn, setAudioOn] = useState(false);
  const audioArmed = useRef(false);

  const regionRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tapRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const progressRef = useRef<ProgressBarsHandle | null>(null);
  const engineRef = useRef<StoryEngine | null>(null);
  const firstFrame = useRef(false);
  const lastRenderT = useRef<number | null>(null);
  const playPending = useRef(false);
  const audioOnRef = useRef(audioOn);
  const reducedRef = useRef(caps.reducedMotion);
  const dprRef = useRef(caps.dpr);
  const toneRef = useRef(tone);
  const resizeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    audioOnRef.current = audioOn;
    reducedRef.current = caps.reducedMotion;
    toneRef.current = tone;
  }, [audioOn, caps.reducedMotion, tone]);

  useEffect(() => {
    markOnce(PERF_MARKS.mount);
  }, []);

  // Client clock only (server snapshot: no note), so hydration never mismatches.
  const staleNote = useSyncExternalStore(
    noSubscribe,
    () =>
      isStaleForDisplay(stats, Date.now()) ? UI.states.stale(formatDay(stats.generatedAt)) : null,
    () => null,
  );

  // ── Audio ───────────────────────────────────────────────────────────

  const syncAudio = useCallback((s: ClockState) => {
    const el = audioRef.current;
    if (!el || playPending.current) return;
    const cmd = audioCommand({
      wanted: audioOnRef.current,
      storyPlaying: !s.ended && s.paused.length === 0,
      storyTime: s.t,
      audioPaused: el.paused,
      audioTime: el.currentTime,
      audioDuration: el.duration,
    });
    if (cmd.type === 'pause') el.pause();
    else if (cmd.type === 'seek') el.currentTime = cmd.at;
    else if (cmd.type === 'play') {
      playPending.current = true;
      try {
        el.currentTime = cmd.at;
      } catch {
        // Before metadata some browsers throw; play() seeks once data arrives.
      }
      el.play()
        .catch(() => {
          audioOnRef.current = false;
          setAudioOn(false);
        })
        .finally(() => {
          playPending.current = false;
        });
    }
  }, []);

  // ── Frame ───────────────────────────────────────────────────────────

  const fadeIn = useCallback(() => {
    canvasRef.current?.animate?.([{ opacity: 0.35 }, { opacity: 1 }], {
      duration: 200,
      easing: 'ease-out',
    });
  }, []);

  const onFrame = useCallback(
    (t: number, s: ClockState) => {
      progressRef.current?.update(t);
      syncAudio(s);
      const engine = engineRef.current;
      if (!engine) return;
      const rt = renderTime(t, s.variant, reducedRef.current);
      if (reducedRef.current && rt === lastRenderT.current) return;
      if (reducedRef.current && lastRenderT.current !== null) fadeIn();
      lastRenderT.current = rt;
      if (engine.render(rt) && !firstFrame.current) {
        firstFrame.current = true;
        setPainted(true);
        reportFirstFrame();
        // Warm the other tone's LUT texture so the tone toggle needs no request.
        if (engine.tier !== 'C') warmLut(toneRef.current === 'clean' ? 'roast' : 'clean');
      }
    },
    [syncAudio, fadeIn],
  );

  const clock = useStoryClock({ variant, enabled: ready, onFrame });
  const { dispatch, redraw, stateRef, view } = clock;

  const forceRedraw = useCallback(() => {
    lastRenderT.current = null;
    redraw();
  }, [redraw]);

  // ── Engine lifecycle (one per canvas) ───────────────────────────────

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const engine = new StoryEngine(
      canvas,
      {
        onTierChange: (tier, reason) => {
          if (tier !== 'C') return;
          // The first-run benchmark picks Lite before anything is shown: no toast.
          if (reason !== BENCHMARK_REASON) setToast(UI.story.liteFallback);
          setReady(false);
          setForceTier('C');
          setCanvasKey((k) => k + 1);
        },
      },
      forceTier,
    );
    engineRef.current = engine;
    const size = () => {
      engine.resize(stage.clientWidth, stage.clientHeight, dprRef.current);
      forceRedraw();
    };
    resizeRef.current = size;
    size();
    const ro = new ResizeObserver(size);
    ro.observe(stage);
    return () => {
      ro.disconnect();
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
      if (resizeRef.current === size) resizeRef.current = null;
    };
    // `forceTier` only changes together with `canvasKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvasKey, forceRedraw]);

  // Zoom / moving the window to another screen changes the DPR.
  useEffect(() => {
    dprRef.current = caps.dpr;
    resizeRef.current?.();
  }, [caps.dpr]);

  // (Re)configure on tone / ratio / canvas changes. A tone change restarts the scene.
  const lastTone = useRef(tone);
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    let cancelled = false;
    const toneChanged = lastTone.current !== tone;
    lastTone.current = tone;
    const started = performance.now();
    void engine.configure({ stats, tone, ratio: effectiveRatio }).then((applied) => {
      if (!applied || cancelled) return;
      markOnce(PERF_MARKS.ready);
      if (process.env.NODE_ENV !== 'production' && firstFrame.current) {
        console.info(
          `[gitreel] compositor rebuilt in ${Math.round(performance.now() - started)} ms (tier ${engine.tier})`,
        );
      }
      setReady(true);
      if (toneChanged) dispatch({ type: 'restart-scene' });
      forceRedraw();
    });
    return () => {
      cancelled = true;
    };
  }, [stats, tone, effectiveRatio, canvasKey, dispatch, forceRedraw]);

  // ── Pausing from outside, audio preference ──────────────────────────

  useEffect(() => {
    dispatch({ type: suspended ? 'pause' : 'resume', reason: 'sheet' });
  }, [suspended, dispatch]);

  useEffect(() => {
    audioArmed.current = readAudioPref(safeLocalStorage());
  }, []);

  useEffect(() => {
    syncAudio(stateRef.current);
  }, [audioOn, view.playing, view.ended, syncAudio, stateRef]);

  const toggleAudio = useCallback(() => {
    const next = !audioOnRef.current;
    audioOnRef.current = next;
    audioArmed.current = false;
    setAudioOn(next);
    writeAudioPref(safeLocalStorage(), next);
    syncAudio(stateRef.current);
  }, [syncAudio, stateRef]);

  // ── Gestures ────────────────────────────────────────────────────────

  const onGesture = useCallback(
    (effect: GestureEffect | KeyEffect) => {
      if (effect === 'exit') return onExit();
      if (effect === 'mute') return toggleAudio();
      if (effect === 'hold-start') setHolding(true);
      if (effect === 'hold-end') setHolding(false);
      const action = clockActionFor(effect);
      if (action) dispatch(action);
    },
    [dispatch, onExit, toggleAudio],
  );

  const onActivation = useCallback(() => {
    // A stored "music on" preference starts the music on the first gesture.
    if (audioArmed.current) {
      audioArmed.current = false;
      audioOnRef.current = true;
      setAudioOn(true);
      syncAudio(stateRef.current);
    }
  }, [syncAudio, stateRef]);

  const gestureHandlers = useMemo(() => ({ onGesture, onActivation }), [onGesture, onActivation]);
  useStoryGestures(tapRef, gestureHandlers, ready && !suspended);

  // Focus the finale CTAs when the story ends while focus is inside the story.
  const ctaRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!view.ended) return;
    const active = document.activeElement;
    if (!active || active === document.body || regionRef.current?.contains(active)) {
      ctaRef.current?.focus({ preventScroll: true });
    }
  }, [view.ended]);

  // ── Render ──────────────────────────────────────────────────────────

  const palette = useMemo(
    () => createPalette(tone, stats.archetype.id),
    [tone, stats.archetype.id],
  );
  const sceneId = SCENES[variant][view.sceneIndex]?.id ?? 'opener';
  const [from, to] = palette.scenes[sceneId];
  const landscape = effectiveRatio === '16:9';
  const chromeHidden = holding;
  const bands = useSyncExternalStore(subscribeResize, portraitHasChromeBands, () => false);
  // 16:9 preview, or a portrait screen with room: the chrome sits above and below the
  // frame instead of over it.
  const chromeOutside = landscape || bands;

  return (
    <div className="bg-ink-950 fixed inset-0 flex items-center justify-center overflow-hidden">
      <StageBackdrop from={from} to={to} layout={!landscape && bands ? 'bands' : 'sides'} />
      <audio ref={audioRef} src={AUDIO_SRC[variant]} preload="none" />

      {caps.viewport === 'desktop' ? (
        <Button
          variant="secondary"
          aria-pressed={landscape}
          onClick={() => setRatio(landscape ? '9:16' : '16:9')}
          className="absolute top-4 right-4 text-sm whitespace-nowrap"
        >
          {landscape ? UI.story.previewPortrait : UI.story.previewLandscape}
        </Button>
      ) : null}

      <section
        ref={regionRef}
        role="region"
        aria-roledescription={UI.story.roleDescription}
        aria-label={UI.story.regionLabel(login)}
        className={cn(
          'relative select-none [-webkit-touch-callout:none] [-webkit-user-select:none]',
          chromeOutside && 'py-[4.5rem]',
        )}
      >
        <div
          ref={stageRef}
          className={cn('relative overflow-hidden', landscape ? STAGE_LANDSCAPE : STAGE_PORTRAIT)}
        >
          <OpenerFirstFrame />
          <canvas
            key={canvasKey}
            ref={canvasRef}
            aria-hidden="true"
            className={cn('absolute inset-0 size-full', painted ? 'opacity-100' : 'opacity-0')}
          />
          {/* Tap layer: taps, holds and swipes (below the chrome). */}
          <div ref={tapRef} aria-hidden="true" className="absolute inset-0 touch-none" />
        </div>

        {/* Top chrome */}
        <div
          className={cn(
            'pointer-events-none absolute inset-x-0 top-0 px-3 pt-[max(0.25rem,env(safe-area-inset-top))] pb-6 transition-opacity duration-200 motion-reduce:transition-none',
            !chromeOutside && 'bg-gradient-to-b from-black/45 to-transparent',
            chromeHidden && 'opacity-0',
          )}
        >
          <div className="pointer-events-auto">
            <ProgressBars
              ref={progressRef}
              variant={variant}
              current={view.sceneIndex}
              onSeek={(index) => dispatch({ type: 'seek-scene', index })}
            />
          </div>
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- same-origin proxy, already sized */}
            <img
              src={`/api/avatar/${encodeURIComponent(login)}?s=96`}
              alt=""
              width={36}
              height={36}
              className="bg-ink-700 size-9 rounded-full"
              draggable={false}
            />
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-sm font-semibold">{handle(login)}</p>
              <p className="text-paper-64 truncate font-mono text-xs font-medium">{yearLabel}</p>
            </div>
            <button
              type="button"
              onClick={onExit}
              aria-label={UI.story.close}
              className="focus-visible:outline-cyan pointer-events-auto flex size-11 items-center justify-center rounded-full focus-visible:outline-2"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          {staleNote ? (
            <p className="bg-ink-950/70 text-paper-64 mt-2 rounded-lg px-3 py-1.5 text-xs font-medium backdrop-blur">
              {staleNote}
            </p>
          ) : null}
        </div>

        {/* Finale CTAs: in the frame's empty bottom safe zone (under the watermark), clear
            of the control bar, so the end card stays visible. */}
        {view.ended ? (
          <div
            className={cn(
              'absolute inset-x-0 flex justify-center gap-2 px-3',
              chromeOutside
                ? 'bottom-[calc(4.5rem+0.75rem)]'
                : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))]',
            )}
          >
            <Button
              ref={ctaRef}
              variant="secondary"
              className="flex-1 text-sm"
              onClick={() => dispatch({ type: 'replay' })}
            >
              {UI.story.replay}
            </Button>
            <ButtonLink href="/" variant="secondary" className="flex-1 text-sm">
              {UI.story.makeYours}
            </ButtonLink>
          </div>
        ) : null}

        {/* Bottom chrome */}
        <div
          className={cn(
            'pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-2 px-3 pt-8 pb-[max(0.75rem,env(safe-area-inset-bottom))] transition-opacity duration-200 motion-reduce:transition-none',
            !chromeOutside && 'bg-gradient-to-t from-black/45 to-transparent',
            chromeHidden && 'opacity-0',
          )}
        >
          <div className="pointer-events-auto">
            <ToneToggle tone={tone} onChange={onToneChange} />
          </div>
          <div className="flex-1" />
          <div className="pointer-events-auto flex items-center gap-2">
            <AudioToggle on={audioOn} onToggle={toggleAudio} />
            <button
              type="button"
              onClick={() => dispatch({ type: 'toggle-pause' })}
              aria-label={view.playing ? UI.story.pause : UI.story.play}
              className="focus-visible:outline-cyan bg-ink-950/60 ring-paper/15 flex size-11 items-center justify-center rounded-full ring-1 backdrop-blur focus-visible:outline-2"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="currentColor">
                {view.playing ? (
                  <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
                ) : (
                  <path d="M8 5.5v13l11-6.5-11-6.5Z" />
                )}
              </svg>
            </button>
            <Button onClick={onRequestExport} className="text-sm whitespace-nowrap">
              {UI.story.getVideo}
            </Button>
          </div>
        </div>

        <h1 className="sr-only">{`${UI.story.regionLabel(login)} · ${yearLabel}`}</h1>
        <SceneA11yText copy={copyAt(copy, variant, view.sceneIndex)} stats={stats} />
        <div className="absolute inset-x-0 top-24 flex justify-center px-6">
          <Toast message={toast} onDone={() => setToast(null)} />
        </div>
      </section>
    </div>
  );
}
