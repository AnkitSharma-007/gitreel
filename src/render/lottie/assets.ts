/**
 * Lottie asset references for scenes (P09 assets in `public/lottie/`). Pure and light:
 * no dotLottie import, so scene modules can use it from the initial chunk.
 *
 * Timing metadata mirrors `public/lottie/manifest.json` (a unit test keeps them in
 * sync). All assets are authored at 30 fps: `frame = tLocal × LOTTIE_FPS`.
 */
import type { ArchetypeId, Tone } from '@/core/types';
import type { LottieAssetRef } from '../types';

export const LOTTIE_FPS = 30;

export type LottieIcon = 'flame' | 'star' | 'sparkle' | 'check';
export type LottieSticker = 'seal' | 'flame-burst' | 'shipped';

export interface LottieMeta {
  /** Total frames. */
  frames: number;
  /** Frame from which the animation holds its final readable pose. */
  settle: number;
  /** Seamless loop range `[in, out)`, or null. */
  loop: readonly [number, number] | null;
  /** Authored square size in px. */
  size: number;
}

const BADGE: LottieMeta = { frames: 60, settle: 40, loop: null, size: 1024 };

const ICONS: Readonly<Record<LottieIcon, LottieMeta>> = {
  flame: { frames: 46, settle: 16, loop: [16, 46], size: 512 },
  star: { frames: 30, settle: 18, loop: null, size: 512 },
  sparkle: { frames: 30, settle: 22, loop: null, size: 512 },
  check: { frames: 24, settle: 20, loop: null, size: 512 },
};

const STICKERS: Readonly<Record<LottieSticker, LottieMeta>> = {
  seal: { frames: 45, settle: 30, loop: null, size: 1024 },
  'flame-burst': { frames: 50, settle: 20, loop: [20, 50], size: 1024 },
  shipped: { frames: 45, settle: 32, loop: null, size: 1024 },
};

const ref = (id: string): LottieAssetRef => ({ id, url: `/lottie/${id}.json` });

/** The archetype badge for a tone (`/lottie/{archetype}-{tone}.json`). */
export function badgeAsset(archetype: ArchetypeId, tone: Tone): LottieAssetRef {
  return ref(`${archetype}-${tone}`);
}

/** A micro-icon (`/lottie/icon-{name}.json`); icons are tone-neutral. */
export function iconAsset(name: LottieIcon): LottieAssetRef {
  return ref(`icon-${name}`);
}

/** A finale sticker for a tone (`/lottie/sticker-{name}-{tone}.json`). */
export function stickerAsset(name: LottieSticker, tone: Tone): LottieAssetRef {
  return ref(`sticker-${name}-${tone}`);
}

/** Timing metadata of an asset id (badge, icon or sticker), or null if unknown. */
export function lottieMeta(id: string): LottieMeta | null {
  const icon = /^icon-(.+)$/.exec(id);
  if (icon) return ICONS[icon[1] as LottieIcon] ?? null;
  const sticker = /^sticker-(.+)-(clean|roast)$/.exec(id);
  if (sticker) return STICKERS[sticker[1] as LottieSticker] ?? null;
  if (/-(clean|roast)$/.test(id)) return BADGE;
  return null;
}

/**
 * The animation frame at `tLocal` seconds after `start`: plays once, then holds the
 * last frame, or (with a loop range) keeps cycling the loop. Never negative.
 */
export function lottieFrame(meta: LottieMeta, tLocal: number, start = 0): number {
  const f = Math.max(0, (tLocal - start) * LOTTIE_FPS);
  const last = meta.frames - 1;
  if (f <= last) return f;
  if (!meta.loop) return last;
  const [a, b] = meta.loop;
  const span = b - a;
  return span > 0 ? a + ((f - a) % span) : last;
}
