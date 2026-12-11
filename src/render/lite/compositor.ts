/**
 * Tier C (Lite) compositor (plan §1.6, §2.2.1): Canvas 2D only.
 *
 * Per frame: `locate(t)` → the scene's `draw2dBackground` (L0 stand-in) → Lottie
 * placements when a renderer is plugged in (L1) → `draw2d` (L2). During the 0.4 s
 * transition window the incoming scene (at `tLocal = 0`) crossfades in over the
 * outgoing one. Then grain. Deterministic: output depends only on `(input, t)`.
 *
 * Worker-safe: works on an `OffscreenCanvas`.
 */
import { createScratchCanvas } from '../assets';
import { easeInOutQuad } from '../easing';
import { timelineVariant } from '../input';
import { fitTransform } from '../layout';
import {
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
  LottieRenderer,
  RenderCanvas,
  RenderInput,
  SceneFrame,
  SceneLayout,
  SceneModule,
  SceneRegistry,
} from '../types';
import { createGrain } from './grain';

export interface LiteOptions {
  scenes: SceneRegistry;
  lottie?: LottieRenderer | null;
  /** Scratch canvas factory (tests). Default `createScratchCanvas`. */
  createCanvas?: (w: number, h: number) => RenderCanvas;
}

function get2d(canvas: RenderCanvas): Ctx2D {
  const ctx = canvas.getContext('2d', { alpha: false }) as Ctx2D | null;
  if (!ctx) throw new Error('Lite compositor: no 2D context on this canvas');
  return ctx;
}

export function createLiteCompositor(
  canvas: RenderCanvas,
  input: RenderInput,
  options: LiteOptions,
): Compositor {
  const makeCanvas = options.createCanvas ?? createScratchCanvas;
  const lottie = options.lottie ?? null;
  const ctx = get2d(canvas);
  const liteInput: RenderInput = input.tier === 'C' ? input : { ...input, tier: 'C' };
  const variant = timelineVariant(input.variant);
  const windows = SCENES[variant];
  const spec = input.layout;
  const grain = createGrain(input.assets.noise, makeCanvas);
  const layouts = new Map<string, SceneLayout>();

  if (!canvas.width || !canvas.height) {
    canvas.width = spec.w;
    canvas.height = spec.h;
  }
  let scratch: { canvas: RenderCanvas; ctx: Ctx2D } | null = null;
  let disposed = false;

  if (lottie) {
    const refs = windows.flatMap((w) => options.scenes[w.id]?.lottie?.assets(liteInput) ?? []);
    if (refs.length) lottie.preload(refs).catch(() => undefined);
  }

  const moduleFor = (id: SceneId): SceneModule => {
    const m = options.scenes[id];
    if (!m) throw new Error(`no scene module registered for "${id}"`);
    return m;
  };

  const layoutFor = (m: SceneModule, id: SceneId): SceneLayout => {
    let l = layouts.get(id);
    if (!l) {
      l = m.layout(spec, liteInput);
      layouts.set(id, l);
    }
    return l;
  };

  const scratchFor = (w: number, h: number) => {
    if (!scratch || scratch.canvas.width !== w || scratch.canvas.height !== h) {
      const c = makeCanvas(w, h);
      scratch = { canvas: c, ctx: get2d(c) };
    }
    return scratch;
  };

  function resetState(c: Ctx2D): void {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.imageSmoothingEnabled = true;
    c.shadowBlur = 0;
    c.shadowColor = 'rgba(0,0,0,0)';
  }

  function drawScene(
    c: Ctx2D,
    win: SceneWindow,
    t: number,
    tLocal: number,
    role: SceneFrame['role'],
    transition: TransitionInfo | undefined,
  ): void {
    const w = c.canvas.width;
    const h = c.canvas.height;
    resetState(c);
    c.fillStyle = input.palette.ink950;
    c.fillRect(0, 0, w, h);
    const { scale, dx, dy } = fitTransform(spec, w, h);
    c.setTransform(scale, 0, 0, scale, dx, dy);
    c.save();
    c.beginPath();
    c.rect(0, 0, spec.w, spec.h);
    c.clip();
    const m = moduleFor(win.id);
    const layout = layoutFor(m, win.id);
    c.save();
    m.draw2dBackground(c, liteInput, tLocal, layout);
    c.restore();
    if (lottie && m.lottie) {
      const frame: SceneFrame = {
        t,
        tLocal,
        duration: win.duration,
        role,
        input: liteInput,
        layout,
      };
      if (transition) frame.transition = transition;
      const placements = m.lottie.frameAt(frame);
      if (placements.length) {
        c.save();
        lottie.draw(c, placements);
        c.restore();
      }
    }
    c.save();
    m.draw2d(c, liteInput, tLocal, layout);
    c.restore();
    c.restore();
  }

  return {
    get tier() {
      return 'C' as const;
    },
    render(t) {
      if (disposed) return;
      const loc = locate(t, variant);
      const win = windows[loc.sceneIndex]!;
      drawScene(ctx, win, loc.t, loc.tLocal, 'current', loc.transition);
      if (loc.transition) {
        const to = windows[loc.transition.toIndex]!;
        const s = scratchFor(canvas.width, canvas.height);
        drawScene(s.ctx, to, loc.t, 0, 'incoming', loc.transition);
        resetState(ctx);
        ctx.globalAlpha = easeInOutQuad(loc.transition.progress);
        ctx.drawImage(s.canvas, 0, 0);
      }
      resetState(ctx);
      grain.apply(ctx, frameAt(loc.t), canvas.width, canvas.height);
      resetState(ctx);
    },
    resize(w, h, dpr) {
      if (disposed) return;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      lottie?.dispose();
      if (scratch) {
        scratch.canvas.width = 0;
        scratch.canvas.height = 0;
        scratch = null;
      }
      layouts.clear();
    },
  };
}
