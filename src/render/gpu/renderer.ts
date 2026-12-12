/**
 * Tier A/B compositor (plan §1.6, §2.5): three.js WebGL2 on an (Offscreen)Canvas.
 *
 * Per frame, for the current scene (and the incoming one during a transition):
 *   L0  scene `gpu.update()` → scene RT (MSAA + depth); scenes without GPU hooks (or
 *       whose setup failed) paint `draw2dBackground` into the 2D layer instead
 *   L1  Lottie placements → the 2D layer canvas (same surface as L2: one upload)
 *   L2  `draw2d` → the 2D layer canvas → premultiplied texture over the scene RT
 * then the post pipeline (`post.ts`): transition → bloom → LUT → vignette → grain.
 * `motionBlurSamples > 1` accumulates sub-frame samples before grain.
 *
 * Deterministic: output depends only on `(input, t, opts)` (seeded hash noise, grain by
 * frame index). Context loss: `preventDefault()`, recover on restore (scene `setup`
 * re-runs, three re-uploads), and on a second loss switch to the Lite compositor,
 * presented through a plain blit when the context comes back.
 */
import {
  CanvasTexture,
  Color,
  LinearFilter,
  LinearSRGBColorSpace,
  NoColorSpace,
  OrthographicCamera,
  WebGLRenderer,
  type BufferGeometry,
  type Camera,
  type Data3DTexture,
  type Object3D,
  type WebGLRenderTarget,
} from 'three';

import { createScratchCanvas } from '../assets';
import { timelineVariant } from '../input';
import { fitTransform } from '../layout';
import { downgradeSessionTier } from '../tier';
import {
  FPS,
  frameAt,
  locate,
  SCENES,
  type SceneId,
  type SceneWindow,
  type TransitionInfo,
} from '../timeline';
import type {
  Compositor,
  Ctx2D,
  GpuCompositorRequest,
  GpuHandle,
  LottieAssetRef,
  LottieRenderer,
  RenderCanvas,
  RenderInput,
  RenderOptions,
  RenderTier,
  SceneFrame,
  SceneLayout,
  SceneModule,
} from '../types';
import { rgb, seedUniform } from './color';
import { THREE_KIT } from './kit';
import { createLutTexture, loadLutData } from './lut';
import { bindObjects } from './objects';
import { createFullscreenTriangle, type ObjectContext } from './objects/context';
import { PostPipeline, type FinalParams, type PostSettings, type Viewport } from './post';
import { impactAfterglow, TRANSITION_INTO, transitionFor } from './transitions';
import './handle';

/** WebGL2 context attributes (P03: our own context, so a null context is caught early). */
export const CONTEXT_ATTRIBUTES: WebGLContextAttributes = Object.freeze({
  alpha: false,
  antialias: false,
  depth: true,
  stencil: false,
  premultipliedAlpha: true,
  preserveDrawingBuffer: false,
  powerPreference: 'high-performance',
});

/** MSAA samples of the scene RT (P03: ≤ 2× keeps 1080p memory in budget on phones). */
export const SCENE_MSAA = 2;

/** Extra members of the GPU compositor (beyond the frozen `Compositor`). */
export interface GpuCompositor extends Compositor {
  /** Resolves once deferred work is done (Lottie assets, async scene setups). Export calls it before frame 0. */
  ready(): Promise<void>;
  /** Diagnostics (dev harness, tests). */
  debugInfo(): GpuDebugInfo;
}

export interface GpuDebugInfo {
  tier: RenderTier;
  requestedTier: 'A' | 'B';
  disposed: boolean;
  contextLost: boolean;
  contextLosses: number;
  samples: number;
  halfFloat: boolean;
  lut: 'png' | 'computed';
  output: { w: number; h: number };
  frame: { x: number; y: number; w: number; h: number };
  memory: { geometries: number; textures: number };
  programs: number;
  calls: number;
  /** Render-target bytes (estimate). */
  targetBytes: number;
  sceneErrors: Record<string, string>;
  lottieReady: boolean;
  /** Renderer counters right after freeing every resource in `dispose()` (should be 0). */
  disposeReport: { geometries: number; textures: number; programs: number } | null;
}

export interface GpuCompositorExtras {
  /** Post settings overrides (tests / tuning). */
  post?: Partial<PostSettings>;
}

interface SceneState {
  ready: boolean;
  value: unknown;
  error?: string;
  pending?: Promise<void>;
}

interface Handle extends GpuHandle {
  target: WebGLRenderTarget | null;
  pxPerUnit: number;
}

// ── Context bookkeeping (several compositors may share one canvas) ─────

const contextUsers = new WeakMap<RenderCanvas, number>();
const releasedContexts = new WeakMap<RenderCanvas, WEBGL_lose_context>();

function waitForRestore(canvas: RenderCanvas, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const target = canvas as EventTarget;
    const done = (ok: boolean) => {
      clearTimeout(timer);
      target.removeEventListener('webglcontextrestored', onRestored);
      resolve(ok);
    };
    const onRestored = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    target.addEventListener('webglcontextrestored', onRestored);
  });
}

/** Get a usable WebGL2 context, reviving one a previous compositor released. */
async function acquireContext(canvas: RenderCanvas): Promise<WebGL2RenderingContext> {
  if (typeof WebGL2RenderingContext === 'undefined')
    throw new Error('GPU compositor: WebGL2 is not available in this scope');
  const gl = canvas.getContext('webgl2', CONTEXT_ATTRIBUTES) as WebGL2RenderingContext | null;
  if (!gl) throw new Error('GPU compositor: webgl2 context creation failed');
  if (gl.isContextLost()) {
    const ext = releasedContexts.get(canvas);
    if (!ext) throw new Error('GPU compositor: the canvas context is lost');
    releasedContexts.delete(canvas);
    const restored = waitForRestore(canvas, 3000);
    ext.restoreContext();
    if (!(await restored) || gl.isContextLost())
      throw new Error('GPU compositor: could not restore the released context');
  }
  return gl;
}

function releaseContext(canvas: RenderCanvas, gl: WebGL2RenderingContext): void {
  const users = (contextUsers.get(canvas) ?? 1) - 1;
  if (users > 0) {
    contextUsers.set(canvas, users);
    return;
  }
  contextUsers.delete(canvas);
  // Free the GPU memory now (and avoid "too many contexts" evictions); a later
  // compositor on this canvas revives it through `releasedContexts`.
  const ext = gl.isContextLost() ? null : gl.getExtension('WEBGL_lose_context');
  if (ext) {
    releasedContexts.set(canvas, ext);
    ext.loseContext();
  }
}

// ── Compositor ────────────────────────────────────────────────────────

function get2d(canvas: RenderCanvas): Ctx2D {
  const ctx = canvas.getContext('2d') as Ctx2D | null;
  if (!ctx) throw new Error('GPU compositor: no 2D context for the layer canvas');
  return ctx;
}

type LayerTexture = CanvasTexture<RenderCanvas>;

function canvasTexture(canvas: RenderCanvas): LayerTexture {
  const tex = new CanvasTexture<RenderCanvas>(canvas);
  tex.premultiplyAlpha = true;
  tex.generateMipmaps = false;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.colorSpace = NoColorSpace;
  return tex;
}

function reset2d(c: Ctx2D): void {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.imageSmoothingEnabled = true;
  c.shadowBlur = 0;
  c.shadowColor = 'rgba(0,0,0,0)';
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function createGpuCompositorImpl(
  req: GpuCompositorRequest,
  extras: GpuCompositorExtras = {},
): Promise<GpuCompositor> {
  const { canvas, input, options } = req;
  const scenes = options.scenes;
  const lottie: LottieRenderer | null = options.lottie ?? null;
  const spec = input.layout;
  const variant = timelineVariant(input.variant);
  const windows = SCENES[variant];
  const gpuInput: RenderInput = { ...input, tier: req.tier };
  const liteInput: RenderInput = { ...input, tier: 'C' };
  const lutPromise = loadLutData(input.tone);

  // Mutable state first: context events can fire during the async setup below.
  let lite: Compositor | null = null;
  let liteCanvas: RenderCanvas | null = null;
  let liteTex: LayerTexture | null = null;
  let disposeReport: GpuDebugInfo['disposeReport'] = null;
  let created = false;
  let outW = canvas.width || spec.w;
  let outH = canvas.height || spec.h;

  // Listeners first (three registers its own before creating a context, too).
  let lost = false;
  let needsRestore = false;
  let losses = 0;
  let disposed = false;
  let tier: RenderTier = req.tier;
  const target = canvas as EventTarget;
  const onLost = (e: Event) => {
    e.preventDefault();
    if (disposed) return;
    lost = true;
    losses++;
    try {
      options.onContextLost?.();
    } catch {
      // Never let a callback break the render loop.
    }
    if (losses >= 2 && !lite && created) dropToLite('webgl-context-lost-twice');
  };
  const onRestored = () => {
    if (disposed) return;
    lost = false;
    needsRestore = true;
  };
  target.addEventListener('webglcontextlost', onLost);
  target.addEventListener('webglcontextrestored', onRestored);

  let gl: WebGL2RenderingContext;
  try {
    gl = await acquireContext(canvas);
  } catch (e) {
    target.removeEventListener('webglcontextlost', onLost);
    target.removeEventListener('webglcontextrestored', onRestored);
    throw e;
  }
  contextUsers.set(canvas, (contextUsers.get(canvas) ?? 0) + 1);

  if (!canvas.width || !canvas.height) {
    canvas.width = spec.w;
    canvas.height = spec.h;
  }
  // three's constructor uploads 1×1 placeholder 3D textures with whatever unpack flags
  // the context has. On a context another compositor still uses (tone switch) those are
  // the canvas-texture flags, and WebGL rejects FLIP_Y / PREMULTIPLY_ALPHA for 3D uploads
  // (INVALID_OPERATION). Clear them for the constructor, then restore them so the other
  // renderer's pixelStorei cache stays true (the new renderer's cache starts empty).
  const unpackFlipY = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) as boolean;
  const unpackPremultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) as boolean;
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  const renderer = new WebGLRenderer({ canvas, context: gl, antialias: false });
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, unpackFlipY);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, unpackPremultiply);
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.setPixelRatio(1);
  renderer.autoClear = false;
  renderer.setSize(canvas.width, canvas.height, false);

  const maxSamples = Number(gl.getParameter(gl.MAX_SAMPLES)) || 0;
  const samples = Math.min(SCENE_MSAA, maxSamples);
  const halfFloat = !!(
    gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float')
  );
  const lutData = await lutPromise;
  const lutTex: Data3DTexture = createLutTexture(lutData.data);
  const fullscreen: BufferGeometry = createFullscreenTriangle();
  const post = new PostPipeline(renderer, fullscreen, {
    samples,
    halfFloat,
    lut: lutTex,
    settings: extras.post,
  });
  const ink = new Color().setRGB(...rgb(input.palette.ink950));
  const seedU = seedUniform(input.seed);

  // Output geometry.
  outW = canvas.width;
  outH = canvas.height;
  let viewport: Viewport = { x: 0, y: 0, w: spec.w, h: spec.h };
  const uPx = { value: 1 };
  const layerCanvas = createScratchCanvas(1, 1);
  let layerCtx = get2d(layerCanvas);
  let layerTex = canvasTexture(layerCanvas);

  const applySize = () => {
    const { scale, dx, dy } = fitTransform(spec, outW, outH);
    const fw = Math.max(1, Math.round(spec.w * scale));
    const fh = Math.max(1, Math.round(spec.h * scale));
    const x = Math.round(dx);
    const y = Math.max(0, outH - Math.round(dy) - fh);
    viewport = { x, y, w: fw, h: fh };
    uPx.value = fw / spec.w;
    post.resize(fw, fh);
    if (layerCanvas.width !== fw || layerCanvas.height !== fh) {
      layerTex.dispose();
      layerCanvas.width = fw;
      layerCanvas.height = fh;
      layerCtx = get2d(layerCanvas);
      layerTex = canvasTexture(layerCanvas);
    }
  };
  applySize();

  const camera2d = new OrthographicCamera(0, spec.w, 0, spec.h, -1000, 1000);
  camera2d.updateProjectionMatrix();
  camera2d.updateMatrixWorld(true);
  const objCtx: ObjectContext = { spec, seed: input.seed, uniforms: { uPx }, fullscreen };
  const handle: Handle = {
    three: THREE_KIT,
    objects: bindObjects(objCtx),
    renderer,
    spec,
    camera2d,
    seed: input.seed,
    target: null,
    pxPerUnit: 1,
    render(object: Object3D, camera?: Camera) {
      renderer.setRenderTarget(handle.target);
      renderer.render(object, camera ?? camera2d);
    },
  };

  // Scene modules, layouts and GPU states (one per timeline window).
  const layouts = new Map<SceneId, SceneLayout>();
  const states = new Map<SceneId, SceneState>();
  const moduleFor = (id: SceneId): SceneModule => {
    const m = scenes[id];
    if (!m) throw new Error(`no scene module registered for "${id}"`);
    return m;
  };
  const layoutFor = (id: SceneId): SceneLayout => {
    let l = layouts.get(id);
    if (!l) {
      l = moduleFor(id).layout(spec, gpuInput);
      layouts.set(id, l);
    }
    return l;
  };

  const setupScene = (id: SceneId): Promise<void> | undefined => {
    const m = moduleFor(id);
    if (!m.gpu) return undefined;
    const st: SceneState = { ready: false, value: undefined };
    states.set(id, st);
    try {
      const r = m.gpu.setup(handle, gpuInput, layoutFor(id));
      if (r instanceof Promise) {
        st.pending = r.then(
          (v) => {
            if (states.get(id) !== st) return;
            st.value = v;
            st.ready = true;
          },
          (e: unknown) => {
            st.error = messageOf(e);
          },
        );
        return st.pending;
      }
      st.value = r;
      st.ready = true;
    } catch (e) {
      st.error = messageOf(e);
    }
    return undefined;
  };

  const disposeScenes = () => {
    for (const [id, st] of states) {
      const m = scenes[id];
      if (st.ready && m?.gpu?.dispose) {
        try {
          m.gpu.dispose(handle, st.value);
        } catch {
          // Best effort.
        }
      }
    }
    states.clear();
  };

  const uniqueIds = [...new Set(windows.map((w) => w.id))];
  await Promise.all(uniqueIds.map((id) => setupScene(id)));

  // ── Lottie (deferred: dotLottie's WASM loads after the first frame, plan §5.9) ──
  const lottieRefs: LottieAssetRef[] = [];
  {
    const seen = new Set<string>();
    for (const id of uniqueIds) {
      for (const ref of moduleFor(id).lottie?.assets(gpuInput) ?? []) {
        if (!seen.has(ref.id)) {
          seen.add(ref.id);
          lottieRefs.push(ref);
        }
      }
    }
  }
  let lottiePreload: Promise<void> | null = null;
  let lottieReady = !lottie || lottieRefs.length === 0;
  const startLottie = (): Promise<void> => {
    if (!lottie || !lottieRefs.length) return Promise.resolve();
    lottiePreload ??= lottie.preload(lottieRefs).then(
      () => {
        lottieReady = true;
      },
      () => {
        lottieReady = true;
      },
    );
    return lottiePreload;
  };

  // ── Drawing ──────────────────────────────────────────────────────────

  const drawScene = (
    win: SceneWindow,
    t: number,
    tLocal: number,
    role: SceneFrame['role'],
    transition: TransitionInfo | undefined,
  ): void => {
    const m = moduleFor(win.id);
    const layout = layoutFor(win.id);
    const st = states.get(win.id);
    post.beginScene(ink);
    handle.target = post.sceneRT;
    handle.pxPerUnit = uPx.value;
    const frame: SceneFrame = { t, tLocal, duration: win.duration, role, input: gpuInput, layout };
    if (transition) frame.transition = transition;
    let gpuDrawn = false;
    if (m.gpu && st?.ready) {
      try {
        m.gpu.update(handle, st.value, frame);
        gpuDrawn = true;
      } catch (e) {
        st.ready = false;
        st.error = messageOf(e);
        post.beginScene(ink);
      }
    }
    const inp = gpuDrawn ? gpuInput : liteInput;
    const c = layerCtx;
    reset2d(c);
    c.clearRect(0, 0, layerCanvas.width, layerCanvas.height);
    c.setTransform(layerCanvas.width / spec.w, 0, 0, layerCanvas.height / spec.h, 0, 0);
    c.save();
    c.beginPath();
    c.rect(0, 0, spec.w, spec.h);
    c.clip();
    if (!gpuDrawn) {
      c.save();
      m.draw2dBackground(c, inp, tLocal, layout);
      c.restore();
    }
    if (lottie && m.lottie) {
      const placements = m.lottie.frameAt(gpuDrawn ? frame : { ...frame, input: inp });
      if (placements.length) {
        c.save();
        lottie.draw(c, placements);
        c.restore();
      }
    }
    c.save();
    m.draw2d(c, inp, tLocal, layout);
    c.restore();
    c.restore();
    layerTex.needsUpdate = true;
    post.drawLayer(layerTex);
  };

  /** Compose (scene(s) + transition) at `t`; returns the frame texture + post params. */
  const compose = (t: number) => {
    const loc = locate(t, variant);
    const win = windows[loc.sceneIndex]!;
    drawScene(win, loc.t, loc.tLocal, 'current', loc.transition);
    if (loc.transition) {
      post.keepOutgoing();
      drawScene(windows[loc.transition.toIndex]!, loc.t, 0, 'incoming', loc.transition);
      const tex = post.transition(
        transitionFor(loc.transition),
        loc.transition.progress,
        loc.t,
        seedU,
      );
      return { tex, chroma: 0, dir: TRANSITION_INTO[loc.transition.toId].dir, t: loc.t };
    }
    return {
      tex: post.sceneTexture,
      chroma: impactAfterglow(win.id, loc.tLocal),
      dir: TRANSITION_INTO[win.id].dir,
      t: loc.t,
    };
  };

  const clearOutput = () => {
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, outW, outH);
    renderer.setClearColor(ink, 1);
    renderer.clear(true, true, false);
  };

  const params = (frame: number, chroma: number, dir: readonly [number, number]): FinalParams => ({
    frame,
    seedUniform: seedU,
    chroma,
    chromaDir: dir,
    pxPerUnit: uPx.value,
  });

  const renderGpu = (t: number, samplesN: number) => {
    renderer.resetState();
    const frame = frameAt(locate(t, variant).t);
    if (samplesN <= 1) {
      const c = compose(t);
      const bloom = post.bloom(c.tex);
      clearOutput();
      post.final(c.tex, bloom, params(frame, c.chroma, c.dir), viewport);
      return;
    }
    for (let k = 0; k < samplesN; k++) {
      const tk = t + ((k + 0.5) / samplesN - 0.5) / FPS;
      const c = compose(tk);
      const bloom = post.bloom(c.tex);
      post.final(c.tex, bloom, params(frame, c.chroma, c.dir), 'graded');
      post.accumulate(k === 0, 1 / samplesN);
    }
    clearOutput();
    post.presentAccum(viewport, params(frame, 0, [1, 0]));
  };

  const restore = () => {
    needsRestore = false;
    if (lite) return;
    // three re-initialised its state on `webglcontextrestored`; every texture, target
    // and program re-uploads on next use. Scenes rebuild what they own.
    disposeScenes();
    for (const id of uniqueIds) void setupScene(id);
  };

  // ── Lite fallback after a second context loss ───────────────────────
  function dropToLite(reason: string): void {
    tier = 'C';
    liteCanvas = createScratchCanvas(Math.max(1, outW), Math.max(1, outH));
    lite = req.createLite(liteCanvas);
    disposeScenes();
    liteTex = canvasTexture(liteCanvas);
    try {
      options.onTierChange?.('C', reason);
    } catch {
      // Ignore callback errors.
    }
    try {
      void downgradeSessionTier(reason).catch(() => undefined);
    } catch {
      // No session storage in this scope.
    }
  }

  const renderLite = (t: number) => {
    if (!lite || !liteCanvas) return;
    lite.render(t);
    if (lost) return;
    renderer.resetState();
    if (!liteTex || liteTex.image !== liteCanvas) {
      liteTex?.dispose();
      liteTex = canvasTexture(liteCanvas);
    }
    liteTex.needsUpdate = true;
    clearOutput();
    post.blit(liteTex, { x: 0, y: 0, w: outW, h: outH });
  };

  let rendered = false;
  const compositor: GpuCompositor = {
    get tier() {
      return tier;
    },
    render(t: number, opts?: RenderOptions) {
      if (disposed || lost) return;
      if (needsRestore) restore();
      if (lite) {
        renderLite(t);
        return;
      }
      renderGpu(t, opts?.motionBlurSamples ?? 1);
      if (!rendered) {
        rendered = true;
        if (lottie && lottieRefs.length) setTimeout(() => void startLottie(), 0);
      }
    },
    resize(w: number, h: number, dpr: number) {
      if (disposed) return;
      outW = Math.max(1, Math.round(w * dpr));
      outH = Math.max(1, Math.round(h * dpr));
      renderer.setSize(outW, outH, false);
      if (lite && liteCanvas) {
        lite.resize(w, h, dpr);
        liteTex?.dispose();
        liteTex = canvasTexture(liteCanvas);
        return;
      }
      applySize();
    },
    async ready() {
      await startLottie();
      await Promise.all([...states.values()].map((s) => s.pending));
    },
    debugInfo(): GpuDebugInfo {
      const info = renderer.info;
      const sceneErrors: Record<string, string> = {};
      for (const [id, st] of states) if (st.error) sceneErrors[id] = st.error;
      return {
        tier,
        requestedTier: req.tier,
        disposed,
        contextLost: lost,
        contextLosses: losses,
        samples,
        halfFloat,
        lut: lutData.source,
        output: { w: outW, h: outH },
        frame: { ...viewport },
        memory: { ...info.memory },
        programs: info.programs?.length ?? 0,
        calls: info.render.calls,
        targetBytes: post.memoryEstimate(),
        sceneErrors,
        lottieReady,
        disposeReport,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeScenes();
      post.dispose();
      layerTex.dispose();
      liteTex?.dispose();
      lutTex.dispose();
      fullscreen.dispose();
      if (lite) lite.dispose();
      else lottie?.dispose();
      layerCanvas.width = 0;
      layerCanvas.height = 0;
      disposeReport = {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs?.length ?? 0,
      };
      renderer.dispose();
      target.removeEventListener('webglcontextlost', onLost);
      target.removeEventListener('webglcontextrestored', onRestored);
      releaseContext(canvas, gl);
      layouts.clear();
    },
  };
  // Warm-up (plan §5.9): compile every program off the clock by drawing each scene
  // window and one transition frame. The caller's first render overwrites the output.
  for (const w of windows) renderGpu(w.start + Math.min(0.5, w.duration / 2), 1);
  const firstTransition = windows[1];
  if (firstTransition) renderGpu(firstTransition.start - 0.2, 1);
  created = true;
  if (losses >= 2) dropToLite('webgl-context-lost-twice');
  return compositor;
}

export type { GpuCompositorRequest };
