/**
 * Renderer contracts (plan §1.6, §2.2.1, §2.5): what every compositor, layer and scene
 * module agrees on.
 *
 * FROZEN CONTRACT (owner P08). Consumers: P10 (GPU + Lottie layers), P11 (story),
 * P12 (export), P13/P14 (scenes), P15. Changing a shape needs owner approval (CONTRIBUTING.md).
 *
 * Worker-safe: types only, no DOM globals beyond canvas/bitmap types.
 */
import type { SceneCopy } from '@/core/copy/types';
import type { ArchetypeId, Ratio, Tone, WrappedStats } from '@/core/types';
import type { SceneId, TransitionInfo } from './timeline';

// ── Tiers ─────────────────────────────────────────────────────────────

/**
 * Quality tier (plan §2.2.1).
 * - `A`: GPU look, export in a worker.
 * - `B`: GPU look, export on the main thread.
 * - `C`: Lite 2D look.
 * - `D`: no video export (PNG cards); the story renders with A/B/C (`TierDecision.render`).
 */
export type Tier = 'A' | 'B' | 'C' | 'D';

/** The tiers a compositor can actually render with. */
export type RenderTier = 'A' | 'B' | 'C';

// ── Geometry & layout ─────────────────────────────────────────────────

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** A logical frame scenes are authored against (plan §2.5). */
export interface LayoutSpec {
  ratio: Ratio;
  /** Logical width: 1080 (9:16) or 1920 (16:9). */
  w: number;
  /** Logical height: 1920 (9:16) or 1080 (16:9). */
  h: number;
  /** Content-safe insets (Instagram/TikTok UI in 9:16; title-safe in 16:9). */
  safe: Insets;
  /** Base unit = min(w, h) / 1080 × 8: the 8 px grid at 1080. */
  u: number;
  orientation: 'portrait' | 'landscape';
}

/**
 * What a scene's `layout()` returns. `boxes` are the named regions in logical px; the
 * dev overlay outlines them and the safe-zone tests check them. Scenes may add any
 * other precomputed geometry.
 */
export interface SceneLayout {
  readonly boxes: Readonly<Record<string, Rect>>;
}

// ── Palette ───────────────────────────────────────────────────────────

/** `#RRGGBB` or `rgba(…)` strings, ready for `fillStyle`. */
export interface Palette {
  /** The tone the palette was built for (the requested tone, even on low activity). */
  tone: Tone;
  ink950: string;
  ink900: string;
  ink700: string;
  paper: string;
  paper64: string;
  volt: string;
  /** Tone primary: ultraviolet (Clean) / magenta (Roast). */
  primary: string;
  /** Tone secondary: cyan (Clean) / ember (Roast). */
  secondary: string;
  /** Heat scale for calendar levels 0–4 (ink → volt). */
  heat: readonly [string, string, string, string, string];
  /** Per-scene gradient `[from, to]` (§5.2). */
  scenes: Readonly<Record<SceneId, readonly [string, string]>>;
  /** Duotone of the user's archetype. */
  archetype: readonly [string, string];
  archetypeId: ArchetypeId;
}

// ── Assets & input ────────────────────────────────────────────────────

/** A seeded RGBA noise tile (grain, dithering). Plain data: cloneable to a worker. */
export interface NoiseTexture {
  readonly size: number;
  readonly seed: number;
  /** `size × size × 4` bytes. */
  readonly data: Uint8ClampedArray;
}

export interface RenderAssets {
  /**
   * Whether the brand faces loaded into this scope's `FontFaceSet` (`document.fonts` or a
   * worker's `self.fonts`). When false, text falls back to the system stack.
   */
  fontsReady: boolean;
  /** The user's avatar (`/api/avatar/{login}`), or null when it failed to load. */
  avatar: ImageBitmap | null;
  noise: NoiseTexture;
}

/** `'low'` = the 16 s low-activity story (`flags.lowActivity`). */
export type RenderVariant = 'full' | 'low';

/**
 * Optional diagnostics sink (dev overlay, tests). Never set in production. Not
 * cloneable: strip it before posting a `RenderInput` to a worker.
 */
export interface RenderDebugSink {
  /** Every text block a scene draws through the primitives. */
  text?(report: TextReport): void;
}

export interface TextReport {
  /** Slot key or a scene-chosen name, e.g. `opener.kicker`. */
  key: string;
  /** The box the text had to fit, logical px. */
  box: Rect;
  /** The bounds the text actually covers, logical px. */
  bounds: Rect;
  /** Font size used, logical px. */
  size: number;
  lines: number;
  overflow: boolean;
}

/**
 * Everything a frame depends on. Same `(input, t, tier)` → same pixels on a device.
 * Build it with `buildRenderInput()` (`src/render/input.ts`).
 *
 * Cloneable to a worker except `debug` (drop it) and `assets.avatar` (an
 * `ImageBitmap`: clone or transfer it).
 */
export interface RenderInput {
  stats: WrappedStats;
  /** `resolveCopy(stats, tone, …)`: the scenes of this story, in order. */
  copy: readonly SceneCopy[];
  /** The requested tone (copy may still be Clean on low activity: see `SceneCopy.tone`). */
  tone: Tone;
  palette: Palette;
  layout: LayoutSpec;
  /** The tier the frame is drawn with. The Lite compositor always passes `'C'`. */
  tier: RenderTier;
  assets: RenderAssets;
  variant: RenderVariant;
  /** Seed for every PRNG and noise source: `fnv1a(lowercase login)`. */
  seed: number;
  debug?: RenderDebugSink;
}

// ── Scenes ────────────────────────────────────────────────────────────

/** A 2D context on a window canvas or an `OffscreenCanvas`. */
export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Ids of dev-only scenes (e.g. P10's layer demo). They never appear in a real story. */
export type DevSceneId = `dev-${string}`;

/** Timing a layer hook receives for one frame. */
export interface SceneFrame<L extends SceneLayout = SceneLayout> {
  /** Global seconds. */
  t: number;
  /** Seconds since the scene started, in `[0, duration]` (0 for an incoming scene). */
  tLocal: number;
  /** Scene window length, seconds. */
  duration: number;
  /** `'incoming'` while drawn as the target of a transition. */
  role: 'current' | 'incoming';
  /** Set during the 0.4 s transition window, on both scenes. */
  transition?: TransitionInfo;
  input: RenderInput;
  layout: L;
}

/**
 * P10's GPU renderer handle, opaque here (`three` may only be imported from
 * `src/render/gpu`). P10 adds its members by declaration merging:
 * `declare module '@/render/types' { interface GpuHandle { … } }`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface GpuHandle {}

/**
 * L0 hooks (plan §2.5). Interface only: implemented by P10, used by P13/P14.
 * Without a GPU layer (Tier C) they are never called and `draw2dBackground` runs instead.
 */
export interface GpuSceneHooks<L extends SceneLayout = SceneLayout, S = unknown> {
  /** Build GPU resources. Called once per compositor, and again after a context restore. */
  setup(gpu: GpuHandle, input: RenderInput, layout: L): S | Promise<S>;
  /** Update uniforms/objects and render the scene's L0 for this frame. */
  update(gpu: GpuHandle, state: S, frame: SceneFrame<L>): void;
  /** Free what `setup` built. */
  dispose?(gpu: GpuHandle, state: S): void;
}

/** A Lottie animation a scene can show (P09 assets). */
export interface LottieAssetRef {
  id: string;
  /** Same-origin URL of the `.json` / `.lottie` file. */
  url: string;
}

/** One Lottie animation to draw this frame. */
export interface LottiePlacement {
  /** `LottieAssetRef.id`. */
  asset: string;
  /** Animation frame (authored at 30 fps: `tLocal × 30`). */
  frame: number;
  /** Where to draw it, logical px. */
  rect: Rect;
  /** 0–1, default 1. */
  opacity?: number;
}

/** L1 hooks (plan §2.5). Interface only: implemented by P10, used by P13/P14. */
export interface LottieSceneHooks<L extends SceneLayout = SceneLayout> {
  /** Assets to preload before the scene starts. */
  assets(input: RenderInput): readonly LottieAssetRef[];
  /** The animations visible at `frame.tLocal` (empty = none). Pure. */
  frameAt(frame: SceneFrame<L>): readonly LottiePlacement[];
}

/**
 * One scene. All draw functions are pure: output depends only on their arguments
 * (no clock, no `Math.random`, no layout reads). They draw in logical px of
 * `input.layout`; the compositor sets the output transform.
 */
export interface SceneModule<L extends SceneLayout = SceneLayout> {
  readonly id: SceneId | DevSceneId;
  /**
   * Seconds into the scene of its "hero" frame (final readable state): used by
   * `pnpm scenes:frames`, golden frames and PNG cards.
   */
  readonly heroTime: number;
  /** Computed once per (spec, input). */
  layout(spec: LayoutSpec, input: RenderInput): L;
  /** L2: type, numbers and 2D graphics. Drawn over L0/L1 on every tier. */
  draw2d(ctx: Ctx2D, input: RenderInput, tLocal: number, layout: L): void;
  /**
   * The L0 fallback for Tier C: a finished-looking 2D background (and any 2D stand-in
   * for the GPU visual). Must paint the whole frame.
   */
  draw2dBackground(ctx: Ctx2D, input: RenderInput, tLocal: number, layout: L): void;
  gpu?: GpuSceneHooks<L>;
  lottie?: LottieSceneHooks<L>;
}

/** Scene modules by id. Every timeline scene id must be present. */
export type SceneRegistry = Readonly<Record<SceneId, SceneModule>>;

// ── Compositor ────────────────────────────────────────────────────────

export interface RenderOptions {
  /** Temporal accumulation samples (export uses 4 in transition windows). Lite ignores it. */
  motionBlurSamples?: 1 | 2 | 4;
}

export interface Compositor {
  /** Draw the frame at global time `t` (seconds, clamped to the story). */
  render(t: number, opts?: RenderOptions): void;
  /**
   * Size the output: the backing store becomes `round(w × dpr) × round(h × dpr)`. The
   * logical frame is scaled uniformly to fit and centered (letterboxed in ink).
   */
  resize(w: number, h: number, dpr: number): void;
  /** Free every resource. The compositor is unusable afterwards. */
  dispose(): void;
  /** The tier actually rendering. Can drop to `'C'` at runtime (e.g. a second context loss). */
  readonly tier: RenderTier;
}

/** Any canvas a compositor can draw to. */
export type RenderCanvas = HTMLCanvasElement | OffscreenCanvas;

/**
 * Draws Lottie placements into a 2D context: lets the Lite compositor keep Lottie
 * (plan §2.2.1, "Lottie kept"). Implemented by P10 (`src/render/lottie`).
 */
export interface LottieRenderer {
  /** Load what the scenes will need. */
  preload(assets: readonly LottieAssetRef[]): Promise<void>;
  /** Draw `placements` (logical px; `ctx` already carries the output transform). */
  draw(ctx: Ctx2D, placements: readonly LottiePlacement[]): void;
  dispose(): void;
}

export interface CompositorOptions {
  /** Scene modules. Default: the registry in `src/render/scenes`. */
  scenes?: SceneRegistry;
  /** Called when the tier drops at runtime (`compositor.tier` already changed). */
  onTierChange?(tier: RenderTier, reason: string): void;
  /** Called on `webglcontextlost` (GPU tiers only). */
  onContextLost?(): void;
  /** Lottie for the Lite path. `createCompositor` fills it from the GPU module when present. */
  lottie?: LottieRenderer | null;
}

/** What `createGpuCompositor` receives. */
export interface GpuCompositorRequest {
  canvas: RenderCanvas;
  input: RenderInput;
  tier: 'A' | 'B';
  options: CompositorOptions & { scenes: SceneRegistry };
  /**
   * Builds the Lite compositor on the same canvas. Call it only before taking a
   * WebGL context on `canvas`, or hand it a fresh canvas for a runtime drop to Lite.
   */
  createLite(canvas?: RenderCanvas): Compositor;
}

/**
 * The module P10 plugs in through `loadGpuCompositor()` (`src/render/index.ts`). Keep
 * its entry thin (lazy-import three and dotLottie inside the functions) so loading it
 * stays cheap.
 */
export interface GpuModule {
  createGpuCompositor(request: GpuCompositorRequest): Promise<Compositor>;
  /** Optional Lottie renderer for Tier C. */
  createLottieRenderer?(input: RenderInput): Promise<LottieRenderer | null>;
}

/** Signature of `createCompositor` (`src/render/index.ts`). */
export type CreateCompositor = (
  canvas: RenderCanvas,
  input: RenderInput,
  tier: Tier,
  options?: CompositorOptions,
) => Promise<Compositor>;
