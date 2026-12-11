/**
 * Renderer entry (plan §1.6): `createCompositor(canvas, input, tier)`.
 *
 * - Tier C (and D, which renders Lite unless told otherwise) → the Lite compositor.
 * - Tier A/B → the GPU compositor from `loadGpuCompositor()`. Until P10 lands there is
 *   no GPU module, so A/B fall back to Lite and `compositor.tier` reports `'C'`.
 *
 * Public exports of this file are a frozen contract (owner P08).
 */
import { createLiteCompositor } from './lite/compositor';
import { SCENE_REGISTRY } from './scenes';
import type {
  Compositor,
  CompositorOptions,
  CreateCompositor,
  GpuModule,
  RenderCanvas,
  RenderInput,
  Tier,
} from './types';

/**
 * P10 wiring point: the only line P10 changes in this file. Replace the body with a
 * dynamic import of the GPU entry, e.g. `return import('./gpu');`. Keep it a dynamic
 * import so `three`/dotLottie stay out of the initial chunk.
 */
async function importGpuModule(): Promise<unknown> {
  return import('./gpu');
}

function isGpuModule(m: unknown): m is GpuModule {
  return !!m && typeof (m as GpuModule).createGpuCompositor === 'function';
}

let gpuModule: Promise<GpuModule | null> | null = null;

/**
 * The GPU layer module, or null when it is absent (before P10) or failed to load.
 * Feature-detected by shape; memoized.
 */
export function loadGpuCompositor(): Promise<GpuModule | null> {
  gpuModule ??= importGpuModule().then(
    (m) => {
      const mod = (m as { default?: unknown } | null)?.default ?? m;
      return isGpuModule(mod) ? mod : null;
    },
    () => null,
  );
  return gpuModule;
}

export const createCompositor: CreateCompositor = async (
  canvas: RenderCanvas,
  input: RenderInput,
  tier: Tier,
  options: CompositorOptions = {},
): Promise<Compositor> => {
  const scenes = options.scenes ?? SCENE_REGISTRY;
  const wantsGpu = tier === 'A' || tier === 'B';
  const gpu = wantsGpu || options.lottie === undefined ? await loadGpuCompositor() : null;

  const lottieFor = async (): Promise<CompositorOptions['lottie']> => {
    if (options.lottie !== undefined) return options.lottie;
    if (!gpu?.createLottieRenderer) return null;
    try {
      return await gpu.createLottieRenderer(input);
    } catch {
      return null;
    }
  };

  if (wantsGpu && gpu) {
    const lottie = await lottieFor();
    try {
      return await gpu.createGpuCompositor({
        canvas,
        input,
        tier,
        options: { ...options, scenes, lottie },
        createLite: (c = canvas) =>
          createLiteCompositor(c, { ...input, tier: 'C' }, { scenes, lottie }),
      });
    } catch {
      // Fall through to Lite.
    }
  }
  return createLiteCompositor(
    canvas,
    { ...input, tier: 'C' },
    { scenes, lottie: await lottieFor() },
  );
};

export { createLiteCompositor } from './lite/compositor';
export {
  PLACEHOLDER_SCENES,
  SCENE_FILE_KEYS,
  SCENE_REGISTRY,
  sceneModule,
  soloRegistry,
} from './scenes';
export {
  buildRenderInput,
  cloneableInput,
  renderTierOf,
  renderVariantOf,
  timelineVariant,
} from './input';
export { layoutSpec, outputSize, safeRect } from './layout';
export { createPalette } from './palette';
export {
  createAssets,
  createNoiseTexture,
  currentFontSet,
  fetchFontBuffers,
  FONT_FACES,
  FONT_FAMILIES,
  loadAvatar,
  loadFontBuffers,
  loadFonts,
  type FontBuffer,
} from './assets';
export {
  answerTierProbe,
  decideTier,
  detectTier,
  downgradeSessionTier,
  parseTierOverride,
  probeMainThread,
  probeWorker,
  runMicroBenchmark,
  workerCapabilities,
  type TierDecision,
  type TierProbe,
  type WorkerCaps,
} from './tier';
export type * from './types';
