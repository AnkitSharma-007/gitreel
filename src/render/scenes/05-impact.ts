/**
 * Scene 5 · Impact (21.0–27.0 s, plan §5.4).
 *
 * - **Type:** four stat tiles (commits, merged PRs, reviews, issues) flip in on
 *   consecutive beats (0, 0.5, 1.0, 1.5 s local), each number rolling while it turns.
 * - **Top repo card:** slides up on the 5th beat (2.0 s local), once the last tile has
 *   turned; its star counter counts up, then a
 *   star shower bursts from the star icon (`icon-star` Lottie).
 * - **No top repo:** the card keeps the copy's no-repo text and drops the stars block
 *   (no counter, no icon, no shower).
 * - **L0 (GPU):** the ultraviolet → magenta (Roast: magenta → ember) flow field and the
 *   shower particles. **Tier C:** the 2D flow field and 2D falling stars.
 *
 * 9:16: headline, 2×2 tiles, repo card. 16:9: headline, 4-across tiles, repo card.
 */
import { BEAT } from '../timeline';
import { clamp01, easeOutBack, easeOutExpo, tween } from '../easing';
import { safeRect } from '../layout';
import { iconAsset, lottieFrame, lottieMeta } from '../lottie/assets';
import { mixHex, withAlpha } from '../palette';
import { drawFitText, fillRoundRect } from '../primitives';
import type { GpuHandle, LayoutSpec, Rect, RenderInput, SceneLayout, SceneModule } from '../types';
import type { FlowBackground, Particles } from '../gpu/objects';
import {
  center,
  drawFitCounter,
  glow,
  paintFlow,
  rect,
  rise,
  scrim,
  slotsOf,
} from './_shared/a-kit';
import { drawCard, drawStarShower, withFlip, withHoles, type Hole } from './_shared/b-kit';

/** Scene-local timing (seconds). Tile `i` starts its flip on beat `i`. */
export const IMPACT_TIMING = Object.freeze({
  kickerIn: 0.05,
  headlineIn: 0.15,
  firstBeat: 0,
  beat: BEAT,
  flip: 0.45,
  roll: 0.6,
  cardIn: 4 * BEAT,
  cardDur: 0.6,
  starsStart: 4 * BEAT + 0.2,
  starsDur: 0.6,
  shower: 4 * BEAT + 0.4,
});

/** Flip progress 0 → 1 of tile `i` (linear; 0 up to the beat frame, > 0 right after). */
export function impactTile(tLocal: number, i: number): number {
  const T = IMPACT_TIMING;
  return tween(tLocal, T.firstBeat + i * T.beat, T.flip);
}

/** Repo card entrance 0 → 1 (eased). */
export function impactCard(tLocal: number): number {
  return tween(tLocal, IMPACT_TIMING.cardIn, IMPACT_TIMING.cardDur, easeOutExpo);
}

type TileKey = 'commits' | 'merged' | 'reviews' | 'issues';
const TILE_KEYS: readonly TileKey[] = ['commits', 'merged', 'reviews', 'issues'];

interface Tile {
  key: TileKey;
  box: Rect;
  accent: Rect;
  counter: Rect;
  label: Rect;
}

export interface ImpactLayout extends SceneLayout {
  readonly boxes: Record<string, Rect>;
  readonly tiles: readonly Tile[];
  readonly hasRepo: boolean;
  readonly align: 'center' | 'left';
}

function tile(key: TileKey, x: number, y: number, w: number, h: number, portrait: boolean): Tile {
  const pad = 32;
  return {
    key,
    box: rect(x, y, w, h),
    accent: rect(x + pad, y + pad, 44, 8),
    counter: rect(x + pad, y + (portrait ? 56 : 60), w - 2 * pad, portrait ? 104 : 112),
    label: rect(x + pad, y + h - pad - 40, w - 2 * pad, 40),
  };
}

export function impactLayout(spec: LayoutSpec, input: RenderInput): ImpactLayout {
  const s = safeRect(spec);
  const portrait = spec.orientation === 'portrait';
  const hasRepo = input.stats.topRepo != null;
  const gap = 28;
  if (portrait) {
    const tw = (s.w - gap) / 2;
    const th = 236;
    const y0 = 580;
    const tiles = TILE_KEYS.map((k, i) =>
      tile(k, s.x + (i % 2) * (tw + gap), y0 + Math.floor(i / 2) * (th + gap), tw, th, true),
    );
    const card = rect(s.x, 1120, s.w, hasRepo ? 380 : 300);
    const ix = card.x + 40;
    const iw = card.w - 80;
    const boxes: Record<string, Rect> = {
      kicker: rect(s.x, 262, s.w, 44),
      headline: rect(s.x, 314, s.w, 196),
      card,
      repoKicker: rect(ix, card.y + 32, 600, 40),
      repoName: rect(ix, card.y + 80, iw, hasRepo ? 128 : 80),
      repoCaption: hasRepo ? rect(ix, card.y + 228, 480, 112) : rect(ix, card.y + 176, iw, 96),
    };
    if (hasRepo) {
      boxes.starIcon = rect(card.x + 552, card.y + 222, 120, 120);
      boxes.starsCounter = rect(card.x + 680, card.y + 222, card.w - 720, 80);
      boxes.starsLabel = rect(card.x + 680, card.y + 306, card.w - 720, 40);
    }
    return { boxes, tiles, hasRepo, align: 'center' };
  }
  const tw = (s.w - 3 * gap) / 4;
  const th = 250;
  const tiles = TILE_KEYS.map((k, i) => tile(k, s.x + i * (tw + gap), 316, tw, th, false));
  const card = rect(s.x, 600, s.w, hasRepo ? 380 : 300);
  const ix = card.x + 48;
  const boxes: Record<string, Rect> = {
    kicker: rect(s.x, 88, 1100, 40),
    headline: rect(s.x, 136, 1300, 150),
    card,
    repoKicker: rect(ix, card.y + 36, 900, 40),
    repoName: hasRepo ? rect(ix, card.y + 84, 1100, 140) : rect(ix, card.y + 84, s.w - 96, 100),
    repoCaption: hasRepo ? rect(ix, card.y + 250, 1100, 96) : rect(ix, card.y + 200, s.w - 96, 70),
  };
  if (hasRepo) {
    boxes.starIcon = rect(card.x + 1176, card.y + 60, 150, 150);
    boxes.starsCounter = rect(card.x + 1346, card.y + 50, card.w - 1394, 130);
    boxes.starsLabel = rect(card.x + 1346, card.y + 200, card.w - 1394, 44);
  }
  return { boxes, tiles, hasRepo, align: 'left' };
}

function tileValue(input: RenderInput, key: TileKey): number {
  const t = input.stats.totals;
  return key === 'commits'
    ? t.commits
    : key === 'merged'
      ? t.mergedPullRequests
      : key === 'reviews'
        ? t.reviews
        : t.issues;
}

function tileAccent(input: RenderInput, i: number): string {
  const [a, b] = input.palette.scenes.impact;
  return [a, mixHex(a, b, 0.5), b, input.palette.volt][i] ?? a;
}

/** Star-shower origin: the centre of the star icon. */
function showerOrigin(l: ImpactLayout): { x: number; y: number } | null {
  const icon = l.boxes.starIcon;
  return icon ? center(icon) : null;
}

const showerOn = (input: RenderInput): boolean => (input.stats.topRepo?.stars ?? 0) > 0;

// ── GPU ───────────────────────────────────────────────────────────────

interface ImpactGpu {
  scene: InstanceType<GpuHandle['three']['Scene']>;
  bg: FlowBackground;
  shower: Particles | null;
}

export const impact: SceneModule<ImpactLayout> = {
  id: 'impact',
  // Every tile and the repo card are in (≤ 2.8 s): 24.5 s global, before the 26.6 s transition.
  heroTime: 3.5,
  layout: (spec, input) => impactLayout(spec, input),

  draw2dBackground(ctx, input, t, l) {
    paintFlow(ctx, input, { colors: input.palette.scenes.impact, t, strength: 0.55, salt: 0x0b05 });
    const o = showerOrigin(l);
    // Tier C stand-in for the bloom behind the star icon (under the Lottie).
    const sIn = tween(t, IMPACT_TIMING.starsStart, 0.3, easeOutExpo);
    if (o && sIn > 0) glow(ctx, o.x, o.y, 150, input.palette.volt, 0.26 * sIn);
    if (o && showerOn(input)) {
      const p = input.palette;
      // The card slides up under the burst: start the shower at the card's final position.
      drawStarShower(
        ctx,
        input.seed,
        {
          time: IMPACT_TIMING.shower,
          x: o.x,
          y: o.y,
          count: 26,
          speed: 1000,
          life: 1.6,
          spread: 1.7,
          gravity: 1300,
          size: 11,
          colors: [p.volt, p.paper, p.secondary],
          salt: 0x0b50,
        },
        t,
      );
    }
  },

  draw2d(ctx, input, t, l) {
    const c = slotsOf(input, 'impact');
    if (!c) return;
    const p = input.palette;
    const b = l.boxes;
    const T = IMPACT_TIMING;
    const align = l.align;

    scrim(ctx, input, rect(0, 0, input.layout.w, b.headline!.y + b.headline!.h + 40), 'top', 0.5);

    const kIn = tween(t, T.kickerIn, 0.5, easeOutExpo);
    if (kIn > 0) {
      drawFitText(ctx, c.kicker, b.kicker!, {
        role: 'mono',
        weight: '500',
        maxSize: 30,
        minSize: 20,
        maxLines: 1,
        tracking: 0.04,
        color: p.secondary,
        alpha: kIn,
        align,
        valign: 'middle',
        key: 'impact.kicker',
        debug: input.debug,
      });
    }
    const hIn = tween(t, T.headlineIn, 0.6, easeOutExpo);
    if (hIn > 0) {
      drawFitText(
        ctx,
        c.headline,
        { ...b.headline!, y: b.headline!.y + rise(hIn, 24) },
        {
          role: 'display',
          weight: '700',
          maxSize: input.layout.orientation === 'portrait' ? 72 : 64,
          minSize: 36,
          maxLines: 3,
          lineHeight: 1.05,
          color: p.paper,
          alpha: hIn,
          align,
          valign: 'top',
          key: 'impact.headline',
          debug: input.debug,
        },
      );
    }

    // Tiles: flip in on consecutive beats; the number rolls while the tile turns.
    const labels: Record<TileKey, string> = {
      commits: c.commitsLabel,
      merged: c.mergedLabel,
      reviews: c.reviewsLabel,
      issues: c.issuesLabel,
    };
    l.tiles.forEach((tl, i) => {
      const k = impactTile(t, i);
      if (k <= 0) return;
      const accent = tileAccent(input, i);
      const start = T.firstBeat + i * T.beat;
      withFlip(ctx, tl.box, easeOutBack(k, 1.6), () => {
        drawCard(ctx, input, tl.box, {
          radius: 28,
          opacity: 0.8,
          rim: [withAlpha(accent, 0.9), withAlpha(p.paper, 0.12)],
          rimWidth: 3,
          sheen: 1,
        });
        // Flash while the tile turns.
        const flash = (1 - k) * 0.5;
        if (flash > 0.01) fillRoundRect(ctx, tl.box, 28, withAlpha(accent, 0.6 * flash));
        ctx.fillStyle = accent;
        ctx.fillRect(tl.accent.x, tl.accent.y, tl.accent.w, tl.accent.h);
        drawFitCounter(ctx, tileValue(input, tl.key), tl.counter, {
          maxSize: input.layout.orientation === 'portrait' ? 112 : 120,
          minSize: 44,
          color: p.paper,
          align: 'left',
          key: `impact.${tl.key}`,
          input,
          progress: tween(t, start, T.roll),
        });
        drawFitText(ctx, labels[tl.key], tl.label, {
          role: 'sans',
          weight: '600',
          maxSize: 34,
          minSize: 22,
          maxLines: 1,
          color: p.paper64,
          valign: 'middle',
          key: `impact.${tl.key}Label`,
          debug: input.debug,
        });
      });
    });

    // Top repo card.
    const cIn = impactCard(t);
    if (cIn > 0) {
      const dy = rise(cIn, 140);
      const shift = (r: Rect): Rect => ({ ...r, y: r.y + dy });
      // Leave a hole for the star Lottie (L1 sits under this layer).
      const holes: Hole[] = [];
      if (b.starIcon && l.hasRepo) {
        const ic = center(shift(b.starIcon));
        const k = tween(t, T.starsStart, 0.3, easeOutExpo);
        holes.push({ x: ic.x, y: ic.y, r: (b.starIcon.w / 2) * k });
      }
      withHoles(ctx, input, holes, () => {
        ctx.save();
        ctx.globalAlpha *= clamp01(cIn * 1.4);
        drawCard(ctx, input, shift(b.card!), {
          radius: 36,
          opacity: 0.84,
          rim: [withAlpha(p.scenes.impact[0], 0.85), withAlpha(p.scenes.impact[1], 0.85)],
          rimWidth: 3,
          sheen: 1.2,
        });
        ctx.restore();
      });
      drawFitText(ctx, c.repoKicker, shift(b.repoKicker!), {
        role: 'mono',
        weight: '500',
        maxSize: 28,
        minSize: 20,
        maxLines: 1,
        tracking: 0.04,
        color: p.secondary,
        alpha: cIn,
        valign: 'middle',
        key: 'impact.repoKicker',
        debug: input.debug,
      });
      drawFitText(ctx, c.repoName, shift(b.repoName!), {
        role: 'display',
        weight: '700',
        maxSize: l.hasRepo ? (input.layout.orientation === 'portrait' ? 60 : 72) : 52,
        minSize: 30,
        maxLines: 2,
        lineHeight: 1.05,
        color: p.paper,
        alpha: cIn,
        valign: 'top',
        key: 'impact.repoName',
        debug: input.debug,
      });
      drawFitText(ctx, c.repoCaption, shift(b.repoCaption!), {
        role: 'sans',
        weight: '500',
        maxSize: 34,
        minSize: 22,
        maxLines: 2,
        color: p.paper64,
        alpha: cIn,
        valign: 'top',
        key: 'impact.repoCaption',
        debug: input.debug,
      });
      if (l.hasRepo && b.starsCounter && b.starsLabel && b.starIcon) {
        const sIn = tween(t, T.starsStart, 0.3, easeOutExpo);
        if (sIn > 0) {
          drawFitCounter(ctx, input.stats.topRepo!.stars, shift(b.starsCounter), {
            maxSize: input.layout.orientation === 'portrait' ? 80 : 120,
            minSize: 36,
            color: p.volt,
            align: 'left',
            key: 'impact.stars',
            input,
            progress: tween(t, T.starsStart, T.starsDur),
            alpha: sIn,
          });
          drawFitText(ctx, c.starsLabel, shift(b.starsLabel), {
            role: 'mono',
            weight: '500',
            maxSize: 28,
            minSize: 20,
            maxLines: 1,
            tracking: 0.04,
            color: p.paper64,
            alpha: sIn,
            valign: 'middle',
            key: 'impact.starsLabel',
            debug: input.debug,
          });
        }
      }
    }
  },

  lottie: {
    assets: (input) => (input.stats.topRepo ? [iconAsset('star')] : []),
    frameAt(f) {
      const icon = f.layout.boxes.starIcon;
      const meta = lottieMeta('icon-star');
      if (!icon || !meta || f.tLocal < IMPACT_TIMING.starsStart) return [];
      const dy = rise(impactCard(f.tLocal), 140);
      return [
        {
          asset: 'icon-star',
          frame: lottieFrame(meta, f.tLocal, IMPACT_TIMING.starsStart),
          rect: { ...icon, y: icon.y + dy },
        },
      ];
    },
  },

  gpu: {
    setup(gpu, input, l) {
      const p = input.palette;
      const scene = new gpu.three.Scene();
      const bg = gpu.objects.flowBackground({ colors: p.scenes.impact, salt: 5, veins: 0.7 });
      scene.add(bg.object);
      const o = showerOrigin(l);
      let shower: Particles | null = null;
      if (o && showerOn(input)) {
        shower = gpu.objects.particles({
          bursts: [
            {
              time: IMPACT_TIMING.shower,
              x: o.x,
              y: o.y,
              count: 90,
              speed: 1150,
              angle: -Math.PI / 2,
              spread: 1.7,
              life: 1.7,
              gravity: 1400,
              drag: 1.6,
              size: 12,
              colors: [p.volt, p.paper, p.secondary],
            },
          ],
          intensity: 1.3,
          salt: 5,
        });
        scene.add(shower.object);
      }
      return { scene, bg, shower } satisfies ImpactGpu;
    },
    update(gpu, state, f) {
      const s = state as ImpactGpu;
      const t = f.tLocal;
      s.bg.update({ t, intensity: 0.78 });
      s.shower?.update({ t });
      gpu.render(s.scene);
    },
    dispose(_gpu, state) {
      const s = state as ImpactGpu;
      s.bg.dispose();
      s.shower?.dispose();
    },
  },
};
