/**
 * Lite grain (plan §2.5): the seeded noise tile overlaid at low amplitude, offset per
 * frame so it shimmers deterministically. Coarse (2 output px per grain) so H.264
 * doesn't smear it into mush.
 */
import { mixSeed } from '../prng';
import type { Ctx2D, NoiseTexture, RenderCanvas } from '../types';

/** Overlay strength (≈ 2–3 % luminance swing). */
export const GRAIN_ALPHA = 0.055;
/** Output pixels per grain. */
export const GRAIN_SCALE = 2;

export interface Grain {
  apply(ctx: Ctx2D, frame: number, w: number, h: number): void;
}

export function createGrain(
  noise: NoiseTexture,
  makeCanvas: (w: number, h: number) => RenderCanvas,
): Grain {
  let pattern: CanvasPattern | null = null;
  let tile: RenderCanvas | null = null;

  const ensure = (ctx: Ctx2D): CanvasPattern | null => {
    if (pattern) return pattern;
    tile = makeCanvas(noise.size, noise.size);
    const tctx = tile.getContext('2d') as Ctx2D | null;
    if (!tctx) return null;
    const img = tctx.createImageData(noise.size, noise.size);
    img.data.set(noise.data);
    tctx.putImageData(img, 0, 0);
    pattern = ctx.createPattern(tile, 'repeat');
    return pattern;
  };

  return {
    apply(ctx, frame, w, h) {
      const p = ensure(ctx);
      if (!p) return;
      const h1 = mixSeed(noise.seed, frame);
      const ox = h1 % noise.size;
      const oy = (h1 >>> 8) % noise.size;
      ctx.save();
      ctx.setTransform(GRAIN_SCALE, 0, 0, GRAIN_SCALE, -ox * GRAIN_SCALE, -oy * GRAIN_SCALE);
      ctx.imageSmoothingEnabled = false;
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = GRAIN_ALPHA;
      ctx.fillStyle = p;
      ctx.fillRect(ox, oy, w / GRAIN_SCALE + 1, h / GRAIN_SCALE + 1);
      ctx.restore();
    },
  };
}
