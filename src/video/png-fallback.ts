/**
 * PNG cards (Tier D, plan §5.6): browsers without WebCodecs / H.264 get the story as
 * still cards instead of a video. One card per scene at its hero frame
 * (`SceneModule.heroTime`) plus the finale's end frame, all 1080×1920, rendered on the
 * main thread with the same compositor and tier as the story.
 *
 * No mediabunny here.
 */
import type { Ratio } from '@/core/types';
import {
  buildRenderInput,
  createCompositor,
  loadGpuCompositor,
  renderVariantOf,
  sceneModule,
  timelineVariant,
} from '@/render';
import { createAssets, loadAvatar, loadFonts } from '@/render/assets';
import { seedFor } from '@/render/prng';
import { DURATION, SCENES, type SceneId } from '@/render/timeline';
import type { RenderCanvas, RenderTier, SceneRegistry } from '@/render/types';
import { detectCapabilities } from './capabilities';
import { exportFileName } from './export-client';
import type { ExportJob, PngCard, PngCardsResult } from './types';

/** Cards are always portrait (Stories / camera roll). */
export const CARD_RATIO: Ratio = '9:16';
export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1920;
/** The finale card is drawn this far before the end (the story's last frame). */
const END_EPSILON = 1 / 30;

export interface CardTime {
  sceneId: SceneId;
  t: number;
  /** File-name key, e.g. `03-streak` or `08-card`. */
  key: string;
}

/** The timestamps the cards are drawn at, in story order. Pure. */
export function cardTimes(variant: 'full' | 'low', heroTime: (id: SceneId) => number): CardTime[] {
  const tv = timelineVariant(variant);
  const scenes = SCENES[tv];
  const pad = (n: number) => String(n).padStart(2, '0');
  const times: CardTime[] = scenes.map((s, i) => {
    const local = Math.min(Math.max(0, heroTime(s.id)), s.duration - END_EPSILON);
    return { sceneId: s.id, t: s.start + local, key: `${pad(i + 1)}-${s.id}` };
  });
  const last = scenes[scenes.length - 1]!;
  times.push({
    sceneId: last.id,
    t: DURATION[tv] - END_EPSILON,
    key: `${pad(scenes.length + 1)}-card`,
  });
  return times;
}

export interface PngCardOptions {
  /** Default: the session's render tier (`detectCapabilities().renderTier`). */
  tier?: RenderTier;
  /** Default: the production scene registry. */
  scenes?: SceneRegistry;
  signal?: AbortSignal;
}

function makeCanvas(w: number, h: number): RenderCanvas {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

async function toPng(canvas: RenderCanvas): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/png' });
  return new Promise((resolve, reject) =>
    (canvas as HTMLCanvasElement).toBlob(
      (b) => (b ? resolve(b) : reject(new Error('toBlob failed'))),
      'image/png',
    ),
  );
}

/** Revoke every card URL. */
export function revokePngCards(result: PngCardsResult | null | undefined): void {
  for (const c of result?.cards ?? []) {
    try {
      URL.revokeObjectURL(c.url);
    } catch {
      // Already revoked.
    }
  }
}

/**
 * Render the cards: `compositor.render(t)` → copy into a 2D canvas in the same task
 * (WebGL drawing buffers are not preserved) → PNG `File`s with object URLs.
 */
export async function renderPngCards(
  job: ExportJob,
  opts: PngCardOptions = {},
): Promise<PngCardsResult> {
  const t0 = performance.now();
  const tier = opts.tier ?? (await detectCapabilities()).renderTier;
  const variant = renderVariantOf(job.stats);
  const login = job.stats.profile.login;
  const [fontsReady, avatar] = await Promise.all([
    loadFonts().catch(() => false),
    loadAvatar(login, { signal: opts.signal }),
  ]);
  const input = buildRenderInput(
    job.stats,
    job.tone,
    CARD_RATIO,
    tier,
    createAssets(seedFor(login), { fontsReady, avatar }),
  );
  const canvas = makeCanvas(CARD_WIDTH, CARD_HEIGHT);
  const copy = makeCanvas(CARD_WIDTH, CARD_HEIGHT);
  const ctx = copy.getContext('2d') as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('PNG cards: no 2D context');
  const gpu = await loadGpuCompositor();
  const lottie = (await gpu?.createLottieRenderer?.(input).catch(() => null)) ?? null;
  const compositor = await createCompositor(canvas, input, tier, { lottie, scenes: opts.scenes });
  const cards: PngCard[] = [];
  try {
    compositor.resize(CARD_WIDTH, CARD_HEIGHT, 1);
    await (compositor as Partial<{ ready(): Promise<void> }>).ready?.();
    await (lottie as Partial<{ ready(): Promise<void> }> | null)?.ready?.();
    const times = cardTimes(variant, (id) => sceneModule(id, opts.scenes).heroTime);
    const base = exportFileName(login, CARD_RATIO, 'png').replace(/\.png$/, '');
    for (const ct of times) {
      if (opts.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
      compositor.render(ct.t);
      ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
      ctx.drawImage(canvas, 0, 0);
      const blob = await toPng(copy);
      const file = new File([blob], `${base}-${ct.key}.png`, { type: 'image/png' });
      cards.push({ file, url: URL.createObjectURL(file), sceneId: ct.sceneId, t: ct.t });
    }
  } catch (e) {
    revokePngCards({ cards, ms: 0, tier });
    throw e;
  } finally {
    compositor.dispose();
    avatar?.close();
    try {
      copy.width = 0;
      copy.height = 0;
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // Best effort.
    }
  }
  return { cards, ms: Math.round(performance.now() - t0), tier: compositor.tier };
}
