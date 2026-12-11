/**
 * GPU layer entry (`GpuModule`, plugged into `loadGpuCompositor()` in
 * `src/render/index.ts`). Thin on purpose: `three` and dotLottie are only reached
 * through the dynamic imports below, so loading this module (which `createCompositor`
 * also does on Tier C, for the Lottie renderer) stays cheap.
 */
import type { GpuCompositorRequest, LottieRenderer, RenderInput, SceneRegistry } from '../types';
import type { GpuCompositor, GpuCompositorExtras } from './renderer';

export async function createGpuCompositor(
  request: GpuCompositorRequest,
  extras?: GpuCompositorExtras,
): Promise<GpuCompositor> {
  const { createGpuCompositorImpl } = await import('./renderer');
  return createGpuCompositorImpl(request, extras);
}

/** The dotLottie renderer (also used by the Lite compositor: "Lottie kept", §2.2.1). */
export async function createLottieRenderer(input: RenderInput): Promise<LottieRenderer | null> {
  const { createLottieLayer } = await import('../lottie/layer');
  return createLottieLayer(input);
}

export interface GpuBenchmarkOptions {
  /** Clock (ms), e.g. `() => performance.now()` (injected: render code never reads it). */
  now: () => number;
  /** Builds the scratch Lite compositor the request needs (from `createLiteCompositor`). */
  createLite: GpuCompositorRequest['createLite'];
  scenes: SceneRegistry;
  /** Output size; default the logical frame. */
  width?: number;
  height?: number;
  frames?: number;
}

/**
 * First-run GPU micro-benchmark for `detectTier({ benchmark })` (plan §2.2.1): renders
 * `frames` frames of the busiest stretch (Heatwave) on a scratch canvas and returns the
 * p95 frame time in ms, GPU included (a 1-pixel read-back after each frame forces the
 * GPU to finish). Returns null when no WebGL2 context is available.
 */
export async function benchmarkGpu(
  input: RenderInput,
  o: GpuBenchmarkOptions,
): Promise<number | null> {
  const { runMicroBenchmark } = await import('../tier');
  const w = o.width ?? input.layout.w;
  const h = o.height ?? input.layout.h;
  const canvas: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(w, h)
      : Object.assign(document.createElement('canvas'), { width: w, height: h });
  let comp: GpuCompositor;
  try {
    comp = await createGpuCompositor({
      canvas,
      input,
      tier: 'B',
      options: { scenes: o.scenes, lottie: null },
      createLite: o.createLite,
    });
  } catch {
    return null;
  }
  try {
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    const px = new Uint8Array(4);
    return runMicroBenchmark(
      (i) => {
        comp.render(3 + i / 30);
        gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      },
      o.now,
      o.frames,
    );
  } finally {
    comp.dispose();
  }
}

export type { GpuCompositor, GpuDebugInfo, GpuCompositorExtras } from './renderer';
export type { LottieLayer } from '../lottie/layer';
export type { GpuObjects } from './objects';
export {
  TRANSITION_INTO,
  TRANSITION_KINDS,
  impactAfterglow,
  transitionFor,
  type TransitionKind,
  type TransitionSpec,
} from './transitions';
