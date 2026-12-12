/**
 * Imperative core of `/dev/scenes`: owns the canvas, the compositor, playback, the
 * overlay/HUD and the `window.__gitreel` harness. React only feeds it configuration.
 */
import type { Ratio, Tone, WrappedStats } from '@/core/types';
import {
  buildRenderInput,
  cloneableInput,
  createAssets,
  createCompositor,
  fetchFontBuffers,
  loadGpuCompositor,
  safeRect,
  PLACEHOLDER_SCENES,
  SCENE_REGISTRY,
  timelineVariant,
  type Compositor,
  type FontBuffer,
  type LottieRenderer,
  type RenderCanvas,
  type RenderInput,
  type RenderOptions,
  type RenderTier,
  type SceneRegistry,
  type TextReport,
} from '@/render';
import { createGpuDemoRegistry, GPU_DEMO_ID } from '@/render/gpu/demo';
import type { GpuDebugInfo } from '@/render/gpu';
import { fitTransform } from '@/render/layout';
import { seedFor } from '@/render/prng';
import { DURATION, FPS, frameAt, locate, SCENES, type SceneId } from '@/render/timeline';

import type {
  BenchmarkResult,
  CaptureResult,
  CompareResult,
  GitReelHarness,
  HistoryEntry,
} from './harness';
import { diffCount, pixelHash, ssim, type Pixels } from './pixels';
import type { WorkerRenderRequest, WorkerRenderResponse } from './scenes.worker';

export interface ControllerConfig {
  fixture: string;
  stats: WrappedStats;
  tone: Tone;
  ratio: Ratio;
  tier: RenderTier;
  fontsReady: boolean;
  avatar: ImageBitmap | null;
  /** Backing store = exact logical size at DPR 1. */
  capture: boolean;
  /** Force the placeholder registry (P08 goldens stay valid after P13/P14 swap scenes in). */
  placeholders: boolean;
  /** `?scenes=dev-layers`: P10's GPU layer demo registry. */
  demo?: boolean;
}

export interface InitialTime {
  t: number | null;
  scene: string | null;
  hero: boolean;
}

export interface ControllerEvents {
  time?(t: number): void;
  playing?(playing: boolean): void;
  tier?(tier: RenderTier): void;
}

const MAX_DPR = 2;

export function newSceneWorker(): Worker {
  return new Worker(new URL('./scenes.worker.ts', import.meta.url), { type: 'module' });
}

export function heroTimeOf(id: string): number {
  return SCENE_REGISTRY[id as SceneId]?.heroTime ?? 0;
}

type Settleable = Partial<{ ready(): Promise<void>; debugInfo(): GpuDebugInfo }>;

/** A Lottie renderer for this scope (P10), or null. */
export async function lottieFor(input: RenderInput): Promise<LottieRenderer | null> {
  const gpu = await loadGpuCompositor();
  return (await gpu?.createLottieRenderer?.(input).catch(() => null)) ?? null;
}

/**
 * Create a compositor and wait for its deferred assets (Lottie, async GPU setups), so
 * captures are deterministic. Works for every tier.
 */
export async function createSettled(
  canvas: RenderCanvas,
  input: RenderInput,
  tier: RenderTier,
  scenes?: SceneRegistry,
): Promise<Compositor> {
  const lottie = await lottieFor(input);
  const comp = await createCompositor(canvas, input, tier, { scenes, lottie });
  await (comp as Settleable).ready?.();
  await (lottie as Settleable | null)?.ready?.();
  return comp;
}

/**
 * Copy a canvas that was just rendered (2D or WebGL, same task) into a 2D canvas and
 * read its pixels. WebGL canvases have no 2D context and clear after compositing.
 */
export function snapshot(src: RenderCanvas): { canvas: HTMLCanvasElement; pixels: Pixels } {
  const canvas = document.createElement('canvas');
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { canvas, pixels: { width: canvas.width, height: canvas.height, data: img.data } };
}

/** Render `t` on a fresh main-thread canvas at `scale` × the logical size. */
async function renderFresh(
  input: RenderInput,
  tier: RenderTier,
  t: number,
  scale = 1,
  scenes?: SceneRegistry,
) {
  const canvas = document.createElement('canvas');
  canvas.width = input.layout.w;
  canvas.height = input.layout.h;
  const comp = await createSettled(canvas, cloneableInput(input), tier, scenes);
  if (scale !== 1)
    comp.resize(Math.round(input.layout.w * scale), Math.round(input.layout.h * scale), 1);
  comp.render(t);
  const shot = snapshot(canvas);
  comp.dispose();
  return shot;
}

async function decodePng(b64: string): Promise<Pixels> {
  // No `fetch('data:…')`: the CSP's `connect-src 'self'` (P16) blocks data: URLs.
  const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], {
    type: 'image/png',
  });
  const bmp = await createImageBitmap(blob, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return { width: c.width, height: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data };
}

function compare(a: Pixels, b: Pixels): CompareResult {
  return { ssim: ssim(a, b), diff: diffCount(a, b), hashA: pixelHash(a), hashB: pixelHash(b) };
}

function drawOverlay(
  canvas: HTMLCanvasElement,
  input: RenderInput,
  reports: readonly TextReport[],
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const spec = input.layout;
  const { scale, dx, dy } = fitTransform(spec, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, dx, dy);
  const s = safeRect(spec);
  ctx.fillStyle = 'rgba(255,0,0,0.18)';
  ctx.fillRect(0, 0, spec.w, s.y);
  ctx.fillRect(0, s.y + s.h, spec.w, spec.h - s.y - s.h);
  ctx.fillRect(0, s.y, s.x, s.h);
  ctx.fillRect(s.x + s.w, s.y, spec.w - s.x - s.w, s.h);
  ctx.lineWidth = 3;
  for (const r of reports) {
    const b = r.bounds;
    const outside = b.x < s.x || b.y < s.y || b.x + b.w > s.x + s.w || b.y + b.h > s.y + s.h;
    ctx.strokeStyle = r.overflow ? '#FF3B3B' : outside ? '#FFB020' : 'rgba(46,230,214,0.9)';
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(r.box.x, r.box.y, r.box.w, r.box.h);
    ctx.setLineDash([]);
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    if (r.overflow) {
      ctx.fillStyle = '#FF3B3B';
      ctx.font = '600 22px ui-monospace, monospace';
      ctx.fillText(`OVERFLOW ${r.key}`, r.box.x + 4, r.box.y - 6);
    }
  }
}

export class ScenesController {
  private canvas: HTMLCanvasElement | null = null;
  private overlayCanvas: HTMLCanvasElement | null = null;
  private hud: HTMLElement | null = null;
  private ro: ResizeObserver | null = null;
  private comp: Compositor | null = null;
  private input: RenderInput | null = null;
  private cfg: ControllerConfig | null = null;
  private generation = 0;
  private t = 0;
  private playing = false;
  private speed = 1;
  private raf = 0;
  private overlay = false;
  private reports: TextReport[] = [];
  private frameTimes: number[] = [];
  private history: HistoryEntry[] = [];
  private endedWaiters: (() => void)[] = [];
  private worker: Worker | null = null;
  private fontBuffers: Promise<FontBuffer[]> | null = null;
  private initial: InitialTime | null;
  private events: ControllerEvents = {};
  private ready = false;
  /** Which kind of context the live canvas holds (a canvas can't switch 2D ↔ WebGL). */
  private contextKind: 'gpu' | '2d' | null = null;
  private benched = false;

  constructor(initial: InitialTime | null) {
    this.initial = initial;
  }

  on(events: ControllerEvents): void {
    this.events = events;
  }

  attach(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, hud: HTMLElement): void {
    this.canvas = canvas;
    this.overlayCanvas = overlay;
    this.hud = hud;
    this.ro = new ResizeObserver(() => this.applySize());
    this.ro.observe(canvas);
  }

  dispose(): void {
    this.generation++;
    this.pause();
    this.ro?.disconnect();
    this.comp?.dispose();
    this.comp = null;
    this.worker?.terminate();
    this.worker = null;
    if (window.__gitreel) delete window.__gitreel;
    delete document.documentElement.dataset.scenesReady;
  }

  get duration(): number {
    return this.input ? DURATION[timelineVariant(this.input.variant)] : DURATION.full;
  }

  private get tlVariant() {
    return timelineVariant(this.input?.variant ?? 'full');
  }

  async configure(cfg: ControllerConfig): Promise<void> {
    const gen = ++this.generation;
    const canvas = this.canvas;
    if (!canvas) return;
    const assets = createAssets(seedFor(cfg.stats.profile.login), {
      fontsReady: cfg.fontsReady,
      avatar: cfg.avatar,
    });
    const input: RenderInput = {
      ...buildRenderInput(cfg.stats, cfg.tone, cfg.ratio, cfg.tier, assets),
      debug: { text: (r) => this.reports.push(r) },
    };
    const kind = cfg.tier === 'C' ? '2d' : 'gpu';
    if (this.contextKind && this.contextKind !== kind) {
      // The live canvas already holds the other context type: reload with the new
      // ?tier= (the URL is synced by ScenesClient) instead of rebuilding the DOM.
      window.location.reload();
      return;
    }
    const comp = await createSettled(canvas, input, cfg.tier, registryFor(cfg));
    if (gen !== this.generation) {
      comp.dispose();
      return;
    }
    this.contextKind = comp.tier === 'C' ? '2d' : 'gpu';
    this.comp?.dispose();
    this.comp = comp;
    this.input = input;
    this.cfg = cfg;
    this.events.tier?.(comp.tier);

    if (this.initial) {
      const init = this.initial;
      this.initial = null;
      let start = init.t ?? 0;
      const win = SCENES[this.tlVariant].find((w) => w.id === init.scene);
      if (win) start = win.start + (init.hero ? heroTimeOf(win.id) : 0);
      this.t = start;
    }
    this.t = Math.min(this.duration, Math.max(0, this.t));
    this.applySize();
    this.installHarness();
    this.ready = true;
    document.documentElement.dataset.scenesReady = '1';
    this.events.time?.(this.t);
    if (!this.benched && new URLSearchParams(window.location.search).get('bench') === '1') {
      this.benched = true;
      setTimeout(() => this.showBenchmark(), 400);
    }
  }

  /**
   * P10 frame-time benchmark on the live canvas: renders every 2nd frame of the story
   * twice (the first pass warms up) and times each frame with a 1-pixel read-back, so
   * GPU work is included.
   */
  benchmark(): BenchmarkResult {
    const canvas = this.canvas!;
    const tier = this.comp?.tier ?? 'C';
    const gl = tier === 'C' ? null : canvas.getContext('webgl2');
    const ctx = gl ? null : canvas.getContext('2d');
    const px = new Uint8Array(4);
    const times: number[] = [];
    const frames = Math.round(this.duration * FPS);
    for (let pass = 0; pass < 2; pass++) {
      for (let f = 0; f < frames; f += 2) {
        const t0 = performance.now();
        this.renderFrame(f / FPS);
        if (gl) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        else ctx?.getImageData(0, 0, 1, 1);
        if (pass === 1) times.push(performance.now() - t0);
      }
    }
    const s = [...times].sort((a, b) => a - b);
    const q = (p: number) => s[Math.min(s.length - 1, Math.ceil(s.length * p) - 1)] ?? 0;
    return {
      tier,
      w: canvas.width,
      h: canvas.height,
      n: s.length,
      p50: q(0.5),
      p95: q(0.95),
      max: s[s.length - 1] ?? 0,
      userAgent: navigator.userAgent,
    };
  }

  private showBenchmark(): void {
    const r = this.benchmark();
    const el = document.createElement('pre');
    el.dataset.testid = 'bench-result';
    el.style.cssText =
      'position:fixed;left:8px;top:8px;z-index:9;margin:0;padding:8px 10px;max-width:calc(100vw - 16px);' +
      'white-space:pre-wrap;font:12px/1.4 ui-monospace,monospace;color:#C6FF3D;background:rgba(7,7,12,.85)';
    el.textContent =
      `bench tier ${r.tier} ${r.w}×${r.h} n=${r.n}\n` +
      `p50 ${r.p50.toFixed(2)} ms  p95 ${r.p95.toFixed(2)} ms  max ${r.max.toFixed(2)} ms\n${r.userAgent}`;
    document.body.appendChild(el);
    this.renderFrame(this.t);
  }

  setOverlay(on: boolean): void {
    this.overlay = on;
    this.renderFrame(this.t);
  }

  setTime(t: number): void {
    this.t = Math.min(this.duration, Math.max(0, t));
    this.renderFrame(this.t);
    this.events.time?.(this.t);
  }

  setSpeed(speed: number): void {
    this.speed = speed > 0 ? speed : 1;
  }

  play(speed?: number, from?: number): void {
    if (speed) this.setSpeed(speed);
    if (from != null) this.t = from;
    else if (this.t >= this.duration) this.t = 0;
    this.history = [];
    cancelAnimationFrame(this.raf);
    this.playing = true;
    this.events.playing?.(true);
    let last = performance.now();
    const tick = (now: number) => {
      if (!this.playing) return;
      this.t = Math.min(this.duration, this.t + ((now - last) / 1000) * this.speed);
      last = now;
      const r = this.renderFrame(this.t);
      if (r) this.history.push({ t: this.t, drawn: r.drawn });
      this.events.time?.(this.t);
      if (this.t >= this.duration) {
        this.pause();
        this.endedWaiters.splice(0).forEach((f) => f());
        return;
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause(): void {
    cancelAnimationFrame(this.raf);
    if (this.playing) {
      this.playing = false;
      this.events.playing?.(false);
    }
  }

  togglePlay(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  async downloadPng(): Promise<void> {
    if (!this.input || !this.cfg) return;
    const { canvas } = await renderFresh(
      this.input,
      this.cfg.tier,
      this.t,
      1,
      registryFor(this.cfg),
    );
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const scene = locate(this.t, this.tlVariant).sceneId;
    a.download = `${this.cfg.fixture}-${scene}-${this.cfg.ratio.replace(':', 'x')}-${this.cfg.tone}-f${frameAt(this.t)}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private applySize(): void {
    const canvas = this.canvas;
    const comp = this.comp;
    const input = this.input;
    if (!canvas || !comp || !input || !this.cfg) return;
    if (this.cfg.capture) {
      comp.resize(input.layout.w, input.layout.h, 1);
    } else {
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      comp.resize(
        canvas.clientWidth || input.layout.w / 2,
        canvas.clientHeight || input.layout.h / 2,
        dpr,
      );
    }
    if (this.overlayCanvas) {
      this.overlayCanvas.width = canvas.width;
      this.overlayCanvas.height = canvas.height;
    }
    this.renderFrame(this.t);
  }

  private renderFrame(time: number, opts?: RenderOptions): { ms: number; drawn: string[] } | null {
    const comp = this.comp;
    const input = this.input;
    if (!comp || !input) return null;
    this.reports = [];
    const t0 = performance.now();
    comp.render(time, opts);
    const ms = performance.now() - t0;
    this.frameTimes.push(ms);
    if (this.frameTimes.length > 240) this.frameTimes.shift();
    const drawn = [
      ...new Set(
        this.reports.filter((r) => r.key.endsWith('.title')).map((r) => r.key.split('.')[0]!),
      ),
    ];
    const ov = this.overlayCanvas;
    if (ov) {
      if (this.overlay) drawOverlay(ov, input, this.reports);
      else ov.getContext('2d')?.clearRect(0, 0, ov.width, ov.height);
    }
    if (this.hud) {
      const times = this.frameTimes;
      const sorted = [...times].sort((a, b) => a - b);
      const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
      const avg = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
      const over = this.reports.filter((r) => r.overflow).map((r) => r.key);
      this.hud.textContent =
        `frame ${frameAt(time)} / ${Math.round(this.duration * FPS)}  t ${time.toFixed(3)} s\n` +
        `render ${ms.toFixed(2)} ms  avg ${avg.toFixed(2)}  p95 ${p95.toFixed(2)} (n=${times.length})\n` +
        `canvas ${this.canvas?.width}×${this.canvas?.height}  text blocks ${this.reports.length}\n` +
        `overflow ${over.length ? over.join(', ') : 'none'}`;
    }
    return { ms, drawn };
  }

  private async workerFrame(time: number): Promise<{ pixels: Pixels; fontsReady: boolean }> {
    const input = this.input;
    const cfg = this.cfg;
    if (!input || !cfg) throw new Error('not ready');
    this.worker ??= newSceneWorker();
    this.fontBuffers ??= fetchFontBuffers(window.location.origin);
    const fonts = await this.fontBuffers;
    const worker = this.worker;
    const id = Math.floor(performance.now() * 1000);
    return new Promise((resolve, reject) => {
      const onMessage = (ev: MessageEvent<WorkerRenderResponse>) => {
        const m = ev.data;
        if (!m || m.id !== id) return;
        worker.removeEventListener('message', onMessage);
        if (m.type === 'error') reject(new Error(m.message));
        else
          resolve({
            pixels: { width: m.width, height: m.height, data: new Uint8ClampedArray(m.data) },
            fontsReady: m.fontsReady,
          });
      };
      worker.addEventListener('message', onMessage);
      const req: WorkerRenderRequest = {
        type: 'render',
        id,
        input: cloneableInput(input),
        fonts,
        w: input.layout.w,
        h: input.layout.h,
        t: time,
        tier: cfg.tier,
        placeholders: cfg.placeholders,
        demo: !!cfg.demo,
      };
      worker.postMessage(req);
    });
  }

  private installHarness(): void {
    const isReady = () => this.ready;
    const history = () => this.history;
    const capture = async (time = this.t, scale = 1): Promise<CaptureResult> => {
      const { canvas, pixels } = await renderFresh(
        this.input!,
        this.cfg!.tier,
        time,
        scale,
        registryFor(this.cfg!),
      );
      return {
        png: canvas.toDataURL('image/png').slice('data:image/png;base64,'.length),
        hash: pixelHash(pixels),
        width: pixels.width,
        height: pixels.height,
      };
    };
    const harness: GitReelHarness = {
      get ready() {
        return isReady();
      },
      state: () => {
        const cfg = this.cfg!;
        return {
          fixture: cfg.fixture,
          t: this.t,
          frame: frameAt(this.t),
          sceneId: locate(this.t, this.tlVariant).sceneId,
          variant: this.input!.variant,
          duration: this.duration,
          ratio: cfg.ratio,
          tone: cfg.tone,
          tier: this.comp?.tier ?? '?',
          requestedTier: cfg.tier,
          fontsReady: cfg.fontsReady,
        };
      },
      renderAt: (time, opts) => {
        this.t = Math.min(this.duration, Math.max(0, time));
        const r = this.renderFrame(this.t, opts);
        return {
          sceneId: locate(this.t, this.tlVariant).sceneId,
          drawn: r?.drawn ?? [],
          ms: r?.ms ?? 0,
        };
      },
      capture,
      compareWorker: async (time = this.t) => {
        const [{ pixels: main }, w] = await Promise.all([
          renderFresh(this.input!, this.cfg!.tier, time, 1, registryFor(this.cfg!)),
          this.workerFrame(time),
        ]);
        return { ...compare(main, w.pixels), workerFontsReady: w.fontsReady };
      },
      compareGolden: async (png, time = this.t, scale = 1) => {
        const [{ pixels }, golden] = await Promise.all([
          renderFresh(this.input!, this.cfg!.tier, time, scale, registryFor(this.cfg!)),
          decodePng(png),
        ]);
        return compare(golden, pixels);
      },
      play: (speed = 1, from = 0) => this.play(speed, from),
      pause: () => this.pause(),
      ended: () => new Promise<void>((res) => this.endedWaiters.push(res)),
      get history() {
        return history();
      },
      frameTimes: () => [...this.frameTimes],
      gpuInfo: () => (this.comp as Settleable | null)?.debugInfo?.() ?? null,
      benchmark: () => this.benchmark(),
      disposeProbe: async (time = this.t) => {
        const canvas = document.createElement('canvas');
        canvas.width = this.input!.layout.w;
        canvas.height = this.input!.layout.h;
        const comp = await createSettled(
          canvas,
          cloneableInput(this.input!),
          this.cfg!.tier,
          registryFor(this.cfg!),
        );
        comp.render(time);
        const before = (comp as Settleable).debugInfo?.() ?? null;
        comp.dispose();
        const after = (comp as Settleable).debugInfo?.() ?? null;
        return { before, after };
      },
    };
    window.__gitreel = harness;
  }
}

let demoRegistry: SceneRegistry | null = null;

function registryFor(
  cfg: Pick<ControllerConfig, 'placeholders' | 'demo'>,
): SceneRegistry | undefined {
  if (cfg.demo) return (demoRegistry ??= createGpuDemoRegistry());
  return cfg.placeholders ? PLACEHOLDER_SCENES : undefined;
}

export { GPU_DEMO_ID };
