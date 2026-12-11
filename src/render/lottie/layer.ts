/**
 * The Lottie layer (plan §1.6 L1, §2.5): dotLottie players seeked frame by frame.
 *
 * - One `DotLottie` per asset, each on its own (Offscreen)Canvas, `autoplay: false`;
 *   `draw()` seeks with the synchronous `setFrame()` (P03 spike) and composites the
 *   player canvas into the caller's 2D context. The GPU compositor calls it on its L1+L2
 *   layer canvas (uploaded as one texture); the Lite compositor on its output canvas.
 * - dotLottie (JS and its self-hosted WASM) loads lazily: `preload()` only queues; the
 *   queue starts on the next macrotask, i.e. after the first frame (plan §5.9). Call
 *   `ready()` (export) to start now and wait for every queued asset.
 * - Works in a worker and on the main thread (main `DotLottie` class + OffscreenCanvas,
 *   P03 verdict GO, so no ImageBitmap round-trip is needed).
 * - Deterministic: the pixels of a placement depend only on `(asset, frame, rect)`.
 *   Assets that are not loaded yet are skipped.
 */
import type * as DotLottieTypes from '@lottiefiles/dotlottie-web';

import type {
  Ctx2D,
  LottieAssetRef,
  LottiePlacement,
  LottieRenderer,
  RenderCanvas,
  RenderInput,
} from '../types';
import { createScratchCanvas } from '../assets';
import { lottieMeta } from './assets';

type DotLottieModule = typeof DotLottieTypes;
type DotLottieInstance = InstanceType<DotLottieModule['DotLottie']>;

/** Player canvas edge (px): authored size, capped so per-frame rasterisation stays cheap. */
export const MAX_PLAYER_SIZE = 768;
/** Load timeout per asset. */
export const LOAD_TIMEOUT_MS = 10_000;

export interface LottieLayer extends LottieRenderer {
  /** Start loading everything queued and resolve when it has loaded (or failed). */
  ready(): Promise<void>;
  /** Ids that finished loading. */
  loaded(): string[];
  /** Ids that failed, with the reason. */
  failed(): Record<string, string>;
}

interface Player {
  ref: LottieAssetRef;
  canvas: RenderCanvas;
  player: DotLottieInstance | null;
  total: number;
  lastFrame: number;
  promise: Promise<void>;
  error?: string;
}

let dotLottie: Promise<DotLottieModule> | null = null;

/**
 * jsDelivr copy of the WASM for `NEXT_PUBLIC_ASSET_CDN=jsdelivr` (plan §10.5 kill switch).
 * Keep the version equal to `@lottiefiles/dotlottie-web` in package.json.
 */
const JSDELIVR_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@lottiefiles/dotlottie-web@0.83.2/dist/dotlottie-player.wasm';

/**
 * The dotLottie module, with the WASM pinned to our own origin, or to the version-pinned
 * jsDelivr URL when the asset-CDN switch is on (a third-party request, allowed by the CSP
 * only in that mode). The package's own CDN fallback is never used.
 */
function loadDotLottie(): Promise<DotLottieModule> {
  dotLottie ??= import('@lottiefiles/dotlottie-web').then((mod) => {
    const wasm =
      process.env.NEXT_PUBLIC_ASSET_CDN?.trim() === 'jsdelivr'
        ? JSDELIVR_WASM_URL
        : new URL(
            '../../../node_modules/@lottiefiles/dotlottie-web/dist/dotlottie-player.wasm',
            import.meta.url,
          ).href;
    mod.DotLottie.setWasmUrl(wasm);
    return mod;
  });
  return dotLottie;
}

function waitForLoad(player: DotLottieInstance): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (player.isLoaded) {
      resolve();
      return;
    }
    const timer = setTimeout(
      () => reject(new Error(`dotLottie load timeout (${LOAD_TIMEOUT_MS} ms)`)),
      LOAD_TIMEOUT_MS,
    );
    player.addEventListener('load', () => {
      clearTimeout(timer);
      resolve();
    });
    player.addEventListener('loadError', (e) => {
      clearTimeout(timer);
      reject(new Error(`dotLottie loadError: ${String((e as { error?: unknown }).error)}`));
    });
  });
}

export function createLottieLayer(_input?: RenderInput): LottieLayer {
  const players = new Map<string, Player>();
  const queue: LottieAssetRef[] = [];
  let scheduled: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const start = (ref: LottieAssetRef): Player => {
    const existing = players.get(ref.id);
    if (existing) return existing;
    const size = Math.min(MAX_PLAYER_SIZE, lottieMeta(ref.id)?.size ?? 512);
    const entry: Player = {
      ref,
      canvas: createScratchCanvas(size, size),
      player: null,
      total: 0,
      lastFrame: -1,
      promise: Promise.resolve(),
    };
    entry.promise = (async () => {
      const [mod, data] = await Promise.all([
        loadDotLottie(),
        fetch(ref.url).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status} for ${ref.url}`);
          return r.text();
        }),
      ]);
      if (disposed) return;
      const player = new mod.DotLottie({
        canvas: entry.canvas as OffscreenCanvas,
        data,
        autoplay: false,
        loop: false,
        renderConfig: { autoResize: false, devicePixelRatio: 1, freezeOnOffscreen: false },
      });
      await waitForLoad(player);
      if (disposed) {
        player.destroy();
        return;
      }
      entry.player = player;
      entry.total = Math.max(1, player.totalFrames);
    })().catch((e: unknown) => {
      entry.error = e instanceof Error ? e.message : String(e);
    });
    players.set(ref.id, entry);
    return entry;
  };

  const flush = () => {
    if (scheduled) clearTimeout(scheduled);
    scheduled = null;
    if (disposed) return;
    for (const ref of queue.splice(0)) start(ref);
  };

  return {
    preload(refs) {
      if (disposed) return Promise.resolve();
      for (const ref of refs) if (!players.has(ref.id)) queue.push(ref);
      scheduled ??= setTimeout(flush, 0);
      return Promise.resolve();
    },
    async ready() {
      flush();
      await Promise.all([...players.values()].map((p) => p.promise));
    },
    loaded() {
      return [...players.values()].filter((p) => p.player).map((p) => p.ref.id);
    },
    failed() {
      const out: Record<string, string> = {};
      for (const p of players.values()) if (p.error) out[p.ref.id] = p.error;
      return out;
    },
    draw(ctx: Ctx2D, placements: readonly LottiePlacement[]) {
      if (disposed) return;
      for (const pl of placements) {
        const entry = players.get(pl.asset);
        const player = entry?.player;
        if (!entry || !player) continue;
        const f = Math.min(entry.total - 1, Math.max(0, pl.frame));
        if (f !== entry.lastFrame) {
          player.setFrame(f);
          entry.lastFrame = f;
        }
        const alpha = pl.opacity ?? 1;
        if (alpha <= 0 || pl.rect.w <= 0 || pl.rect.h <= 0) continue;
        ctx.save();
        ctx.globalAlpha *= Math.min(1, alpha);
        ctx.drawImage(entry.canvas, pl.rect.x, pl.rect.y, pl.rect.w, pl.rect.h);
        ctx.restore();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (scheduled) clearTimeout(scheduled);
      queue.length = 0;
      for (const p of players.values()) {
        try {
          p.player?.destroy();
        } catch {
          // Already gone.
        }
        p.player = null;
        p.canvas.width = 0;
        p.canvas.height = 0;
      }
      players.clear();
    },
  };
}
