/**
 * `StoryEngine`: owns the story's compositor on one canvas (browser only).
 *
 * Tier (plan §2.2.1), decided once per session by `detectTier()` (worker handshake +
 * the 30-frame Heatwave GPU micro-benchmark, p95 > 24 ms → Lite), memoized by
 * `src/render/tier.ts`:
 * - **First visit with WebGL2 (fast path):** the GPU story compositor is built right
 *   away, in parallel with the worker handshake, and the micro-benchmark runs *on it*
 *   while the canvas is still hidden (same frames and read-back as P10's
 *   `benchmarkGpu`, at the story's own size). This saves building a second compositor
 *   before the first frame. If the decision is Lite, the player remounts the canvas as
 *   Tier C before anything is shown (`onTierChange('C', 'benchmark')`).
 * - **Otherwise** (stored decision, `?tier=` Lite override, no WebGL2): decide first,
 *   then build the compositor for `decision.render`.
 *
 * Fonts and the avatar load once, in parallel. `configure()` rebuilds the compositor for
 * a tone or ratio change; superseded calls are dropped. A runtime drop to Tier C (second
 * WebGL context loss) is reported through `onTierChange`, and the player remounts the
 * canvas with `forceTier: 'C'`, because a canvas that had a WebGL context cannot get a
 * 2D one.
 */
import type { Ratio, Tone, WrappedStats } from '@/core/types';
import { markOnce, PERF_MARKS } from '@/lib/perf';
import {
  buildRenderInput,
  createCompositor,
  createLiteCompositor,
  detectTier,
  loadAvatar,
  loadFonts,
  loadGpuCompositor,
  runMicroBenchmark,
  SCENE_REGISTRY,
  type Compositor,
  type CompositorOptions,
  type RenderAssets,
  type RenderTier,
  type TierDecision,
} from '@/render';
import { createAssets, createScratchCanvas } from '@/render/assets';
import type { GpuBenchmarkOptions } from '@/render/gpu';
import { seedFor } from '@/render/prng';
import { BENCHMARK_FRAMES, parseTierOverride, TIER_STORAGE_KEY } from '@/render/tier';
import { CUES, FPS } from '@/render/timeline';

export interface StoryConfig {
  stats: WrappedStats;
  tone: Tone;
  ratio: Ratio;
}

export interface EngineEvents {
  onTierChange?(tier: RenderTier, reason: string): void;
  onContextLost?(): void;
}

/** Reason passed to `onTierChange` when the first-run benchmark picks Lite. */
export const BENCHMARK_REASON = 'benchmark';

type BenchmarkModule = {
  benchmarkGpu?: (
    input: ReturnType<typeof buildRenderInput>,
    o: GpuBenchmarkOptions,
  ) => Promise<number | null>;
};

function newProbeWorker(): Worker {
  return new Worker(new URL('./tier-probe.worker.ts', import.meta.url), { type: 'module' });
}

function hasStoredDecision(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && !!sessionStorage.getItem(TIER_STORAGE_KEY);
  } catch {
    return false;
  }
}

function search(): string {
  return typeof location === 'undefined' ? '' : location.search;
}

/** WebGL2 exists and nobody asked for Lite / cards: worth starting the GPU path early. */
function gpuLikely(): boolean {
  if (typeof WebGL2RenderingContext === 'undefined') return false;
  const o = parseTierOverride(search());
  return o !== 'C' && o !== 'D';
}

let gpuChunks: Promise<unknown> | null = null;

/**
 * Starts downloading the GPU renderer chunk (three.js) now, instead of one round trip
 * later when `createGpuCompositor` imports it behind the thin `gpu/index` entry. Also
 * starts the tone's LUT fetch (memoized), which the GPU compositor otherwise only
 * requests once it is created, right before the first-frame benchmark (P17).
 */
function warmGpuChunks(tone: Tone): void {
  if (!gpuLikely()) return;
  gpuChunks ??= import('@/render/gpu/renderer').catch(() => null);
  void import('@/render/gpu/lut').then((m) => m.loadLutData(tone)).catch(() => {});
}

/** P10's scratch-canvas benchmark (slow path only: decision needed before a compositor). */
async function scratchBenchmark(
  cfg: StoryConfig,
  size: { w: number; h: number },
): Promise<number | null> {
  const gpu = (await loadGpuCompositor()) as BenchmarkModule | null;
  if (!gpu?.benchmarkGpu) return null;
  const input = buildRenderInput(cfg.stats, cfg.tone, cfg.ratio, 'B');
  const lite = { ...input, tier: 'C' as const };
  return gpu.benchmarkGpu(input, {
    now: () => performance.now(),
    createLite: (c) =>
      createLiteCompositor(c ?? createScratchCanvas(input.layout.w, input.layout.h), lite, {
        scenes: SCENE_REGISTRY,
      }),
    scenes: SCENE_REGISTRY,
    width: size.w > 0 ? size.w : undefined,
    height: size.h > 0 ? size.h : undefined,
  });
}

/**
 * The §2.2.1 micro-benchmark on an existing GPU compositor: 30 Heatwave frames, each
 * followed by a 1-pixel read-back so GPU time counts (as in P10's `benchmarkGpu`).
 */
function benchmarkOn(comp: Compositor, canvas: HTMLCanvasElement): number {
  const gl = canvas.getContext('webgl2');
  const px = new Uint8Array(4);
  return runMicroBenchmark(
    (i) => {
      comp.render(CUES.drop + i / FPS);
      gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    },
    () => performance.now(),
    BENCHMARK_FRAMES,
  );
}

function deferred<T>(): { promise: Promise<T>; resolve(v: T): void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const avatarCache = new Map<string, Promise<ImageBitmap | null>>();

function avatarFor(login: string): Promise<ImageBitmap | null> {
  const key = login.toLowerCase();
  let p = avatarCache.get(key);
  if (!p) {
    p = loadAvatar(login);
    avatarCache.set(key, p);
  }
  return p;
}

export class StoryEngine {
  private comp: Compositor | null = null;
  private generation = 0;
  private disposed = false;
  private size = { w: 0, h: 0, dpr: 1 };
  private decision: TierDecision | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly events: EngineEvents = {},
    private readonly forceTier: RenderTier | null = null,
  ) {}

  get tier(): RenderTier | null {
    return this.comp?.tier ?? null;
  }

  get tierDecision(): TierDecision | null {
    return this.decision;
  }

  get ready(): boolean {
    return this.comp !== null;
  }

  /**
   * Builds (or rebuilds) the compositor for `cfg`. Resolves true when it was applied,
   * false when a newer call or `dispose()` superseded it (or the canvas must remount).
   */
  async configure(cfg: StoryConfig): Promise<boolean> {
    const gen = ++this.generation;
    const live = () => !this.disposed && gen === this.generation;
    const backing = {
      w: Math.round(this.size.w * this.size.dpr),
      h: Math.round(this.size.h * this.size.dpr),
    };
    const assets = this.assets(cfg.stats).then((a) => (markOnce(PERF_MARKS.assets), a));

    if (!this.forceTier && !this.decision && !hasStoredDecision() && gpuLikely()) {
      return this.configureOptimistic(cfg, assets, live);
    }

    warmGpuChunks(cfg.tone);
    const [decision, a] = await Promise.all([
      this.forceTier
        ? Promise.resolve(null)
        : detectTier({
            search: search(),
            createWorker: typeof Worker === 'function' ? newProbeWorker : undefined,
            benchmark: () => scratchBenchmark(cfg, backing),
          }).then((d) => (markOnce(PERF_MARKS.tier), d)),
      assets,
    ]);
    if (!live()) return false;
    if (decision) this.decision = decision;
    const tier: RenderTier = this.forceTier ?? decision?.render ?? 'C';
    const comp = await this.build(cfg, tier, a);
    return this.swapIn(comp, live);
  }

  /** First visit: build the GPU compositor while the worker handshake runs. */
  private async configureOptimistic(
    cfg: StoryConfig,
    assets: Promise<RenderAssets>,
    live: () => boolean,
  ): Promise<boolean> {
    warmGpuChunks(cfg.tone);
    const bench = deferred<number | null>();
    const decided = detectTier({
      search: search(),
      createWorker: typeof Worker === 'function' ? newProbeWorker : undefined,
      benchmark: () => bench.promise,
    }).then((d) => (markOnce(PERF_MARKS.tier), d));

    let comp: Compositor | null = null;
    try {
      comp = await this.build(cfg, 'B', await assets);
      if (this.size.w > 0) comp.resize(this.size.w, this.size.h, this.size.dpr);
      // Lite fallback inside createCompositor (GPU creation failed): treat as a miss.
      bench.resolve(comp.tier === 'C' ? null : benchmarkOn(comp, this.canvas));
    } catch {
      bench.resolve(Infinity);
    }

    const decision = await decided;
    this.decision = decision;
    if (!comp || !live()) {
      comp?.dispose();
      return false;
    }
    if (decision.render === 'C' && comp.tier !== 'C') {
      // The GPU path missed its budget: remount this canvas as Lite (nothing shown yet).
      comp.dispose();
      this.events.onTierChange?.('C', BENCHMARK_REASON);
      return false;
    }
    return this.swapIn(comp, live);
  }

  private async build(cfg: StoryConfig, tier: RenderTier, assets: RenderAssets): Promise<Compositor> {
    const input = buildRenderInput(cfg.stats, cfg.tone, cfg.ratio, tier, assets);
    let created: Compositor | null = null;
    const options: CompositorOptions = {
      onTierChange: (t, reason) => {
        if (created && created === this.comp) this.events.onTierChange?.(t, reason);
      },
      onContextLost: () => {
        if (created && created === this.comp) this.events.onContextLost?.();
      },
    };
    created = await createCompositor(this.canvas, input, tier, options);
    return created;
  }

  private swapIn(comp: Compositor, live: () => boolean): boolean {
    if (!live()) {
      comp.dispose();
      return false;
    }
    const old = this.comp;
    this.comp = comp;
    if (old && old !== comp) old.dispose();
    if (this.size.w > 0) comp.resize(this.size.w, this.size.h, this.size.dpr);
    return true;
  }

  /** CSS size of the stage and the (capped) device pixel ratio. */
  resize(w: number, h: number, dpr: number): void {
    this.size = { w, h, dpr };
    if (w > 0 && h > 0) this.comp?.resize(w, h, dpr);
  }

  render(t: number): boolean {
    if (!this.comp) return false;
    this.comp.render(t, { motionBlurSamples: 1 });
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.comp?.dispose();
    this.comp = null;
  }

  private async assets(stats: WrappedStats): Promise<RenderAssets> {
    const [fontsReady, avatar] = await Promise.all([
      loadFonts().catch(() => false),
      avatarFor(stats.profile.login),
    ]);
    return createAssets(seedFor(stats.profile.login), { fontsReady, avatar });
  }
}
