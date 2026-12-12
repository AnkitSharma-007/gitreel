/**
 * Scene 7 · Finale (31.0–35.0 s; 13.0–16.0 s in the low-activity story, plan §5.4).
 *
 * - **Type:** the summary card settles: kicker, display name, year label, a stat grid
 *   (total, longest streak, top language, top-repo stars; the stars cell is dropped when
 *   there is no top repo), the archetype badge + name, sign-off and CTA. The content
 *   rises in with the card (never an empty card), everything is settled by ~1.9 s and
 *   the full card then holds to the end. The watermark `{siteHost}/{login}` stamps in on
 *   the 32.0 s (14.0 s) cue.
 * - **Lottie:** the year seal sticker (the year is drawn on its centre disc by the type
 *   layer) and the settled archetype badge.
 * - **L0 (GPU):** the brand flow field and subtle confetti. **Tier C:** 2D flow + confetti.
 * - Designed to read as a still: it doubles as the PNG card and the poster frame, so
 *   every text block is ≥ 28 logical px once settled.
 *
 * 9:16: full-bleed card inside the safe zone, watermark under it (y ≈ 1540).
 * 16:9: centred card, watermark under it.
 */
import { clamp01, easeOutBack, easeOutExpo, tween } from '../easing';
import { safeRect } from '../layout';
import { badgeAsset, lottieFrame, lottieMeta, stickerAsset } from '../lottie/assets';
import { languageDisplayColors, mixHex, withAlpha } from '../palette';
import { drawFitText } from '../primitives';
import { CUES, LOW_ACTIVITY_CUES } from '../timeline';
import type {
  GpuHandle,
  LayoutSpec,
  LottiePlacement,
  Rect,
  RenderInput,
  RenderVariant,
  SceneLayout,
  SceneModule,
} from '../types';
import type { Confetti, FlowBackground } from '../gpu/objects';
import { center, drawFitCounter, paintFlow, rect, rise, slotsOf } from './_shared/a-kit';
import { drawCard, drawConfetti, withHoles, type Hole } from './_shared/b-kit';

/**
 * The watermark cue, seconds into the finale, per story: full 32.0 − 31.0 = 1.0,
 * low-activity 14.0 − 13.0 = 1.0.
 */
export const FINALE_WATERMARK: { readonly [V in RenderVariant]: number } = Object.freeze({
  full: CUES.watermark - CUES.outro,
  low: LOW_ACTIVITY_CUES.watermark - LOW_ACTIVITY_CUES.outro,
});

/** Scene-local timing (seconds). */
export const FINALE_TIMING = Object.freeze({
  cardIn: 0,
  cardDur: 0.55,
  // The type starts with the card, so the card is never shown empty.
  kickerIn: 0,
  headlineIn: 0.04,
  yearIn: 0.12,
  cellsIn: 0.1,
  cellStagger: 0.07,
  sealIn: 0.35,
  sealYearIn: 1.0,
  badgeIn: 0.5,
  nameIn: 0.55,
  signoffIn: 0.7,
  ctaIn: 0.9,
  confetti: 0.1,
});

/** Watermark: 0 before the cue frame, fully opaque from it (it stamps in on the beat). */
export function finaleWatermark(
  tLocal: number,
  variant: RenderVariant,
): { alpha: number; settle: number } {
  const at = FINALE_WATERMARK[variant];
  if (tLocal < at - 1e-6) return { alpha: 0, settle: 0 };
  return { alpha: 1, settle: tween(tLocal, at, 0.35, easeOutExpo) };
}

/** Minimum text size (logical px) of every settled finale block: legible at 50 % scale. */
export const FINALE_MIN_TEXT = 28;

type CellKind = 'total' | 'streak' | 'language' | 'stars';

interface Cell {
  kind: CellKind;
  box: Rect;
  value: Rect;
  label: Rect;
}

export interface FinaleLayout extends SceneLayout {
  readonly boxes: Record<string, Rect>;
  readonly cells: readonly Cell[];
}

function cells(
  kinds: readonly CellKind[],
  area: Rect,
  gap: number,
  h: number,
  pad: number,
): Cell[] {
  const half = (area.w - gap) / 2;
  const make = (kind: CellKind, x: number, y: number, w: number): Cell => ({
    kind,
    box: rect(x, y, w, h),
    value: rect(x + pad, y + 24, w - 2 * pad, Math.round(h * 0.5)),
    label: rect(x + pad, y + h - 24 - 64, w - 2 * pad, 64),
  });
  if (kinds.length === 4) {
    return kinds.map((k, i) =>
      make(k, area.x + (i % 2) * (half + gap), area.y + Math.floor(i / 2) * (h + gap), half),
    );
  }
  // Three cells: the total spans the first row.
  const [first, ...rest] = kinds;
  return [
    make(first!, area.x, area.y, area.w),
    ...rest.map((k, i) => make(k, area.x + i * (half + gap), area.y + h + gap, half)),
  ];
}

export function finaleLayout(spec: LayoutSpec, input: RenderInput): FinaleLayout {
  const s = safeRect(spec);
  const kinds: CellKind[] = input.stats.topRepo
    ? ['total', 'streak', 'language', 'stars']
    : ['total', 'streak', 'language'];
  if (spec.orientation === 'portrait') {
    const card = rect(s.x, 262, s.w, 1236);
    const ix = card.x + 48;
    const iw = card.w - 96;
    const seal = rect(card.x + card.w - 248, 286, 216, 216);
    return {
      boxes: {
        card,
        kicker: rect(ix, 300, 600, 44),
        seal,
        sealYear: rect(seal.x + seal.w / 2 - 56, seal.y + seal.h / 2 - 26, 112, 52),
        headline: rect(ix, 352, 640, 128),
        yearLabel: rect(ix, 484, 640, 72),
        badge: rect(ix, 1100, 160, 160),
        archetypeName: rect(ix + 184, 1120, iw - 184, 120),
        signoff: rect(ix, 1280, iw, 96),
        cta: rect(ix, 1392, iw, 80),
        watermark: rect(s.x, 1508, s.w, 68),
      },
      cells: cells(kinds, rect(ix, 576, iw, 500), 24, 238, 28),
    };
  }
  const card = rect(s.x + 64, 80, s.w - 128, 836);
  const lx = card.x + 56;
  const lw = 760;
  const gx = 1000;
  const gw = card.x + card.w - 56 - gx;
  const seal = rect(card.x + card.w - 56 - 216, 100, 216, 216);
  return {
    boxes: {
      card,
      kicker: rect(lx, 120, lw, 44),
      seal,
      sealYear: rect(seal.x + seal.w / 2 - 56, seal.y + seal.h / 2 - 26, 112, 52),
      headline: rect(lx, 172, lw, 140),
      yearLabel: rect(lx, 318, lw, 72),
      badge: rect(lx, 420, 180, 180),
      archetypeName: rect(lx + 204, 440, lw - 204, 140),
      signoff: rect(lx, 640, lw, 110),
      cta: rect(lx, 780, lw, 100),
      watermark: rect(card.x, 936, card.w, 64),
    },
    cells: cells(kinds, rect(gx, 340, gw, 540), 24, 258, 24),
  };
}

// ── GPU ───────────────────────────────────────────────────────────────

interface FinaleGpu {
  scene: InstanceType<GpuHandle['three']['Scene']>;
  bg: FlowBackground;
  confetti: Confetti;
}

function confettiColors(input: RenderInput): string[] {
  const p = input.palette;
  return [p.primary, p.secondary, p.volt, p.paper];
}

export const finale: SceneModule<FinaleLayout> = {
  id: 'finale',
  // Everything settled (the seal lands by 1.85 s), watermark in, confetti still falling
  // (32.9 s / 14.9 s global).
  heroTime: 1.9,
  layout: (spec, input) => finaleLayout(spec, input),

  draw2dBackground(ctx, input, t) {
    paintFlow(ctx, input, { colors: input.palette.scenes.finale, t, strength: 0.55, salt: 0x0b07 });
    drawConfetti(
      ctx,
      input.seed,
      {
        area: rect(0, 0, input.layout.w, input.layout.h),
        start: FINALE_TIMING.confetti,
        count: 70,
        spread: 1.6,
        fall: 380,
        colors: confettiColors(input),
        size: [12, 20],
        opacity: 0.75,
        salt: 0x0b70,
      },
      t,
    );
  },

  draw2d(ctx, input, t, l) {
    const c = slotsOf(input, 'finale');
    if (!c) return;
    const p = input.palette;
    const b = l.boxes;
    const T = FINALE_TIMING;
    const portrait = input.layout.orientation === 'portrait';
    const s = input.stats;

    // The card settles (scale 0.96 → 1, fade in).
    const cIn = tween(t, T.cardIn, T.cardDur, easeOutExpo);
    if (cIn > 0) {
      const cc = center(b.card!);
      const sc = 0.96 + 0.04 * cIn;
      // Cut-outs for the seal and the badge (L1 sits under this layer).
      const hole = (r: Rect, k: number): Hole => ({ ...center(r), r: r.w * 0.47 * k });
      const holes = [
        hole(b.seal!, tween(t, T.sealIn, 0.4, easeOutExpo)),
        hole(b.badge!, tween(t, T.badgeIn, 0.5, easeOutExpo)),
      ];
      withHoles(ctx, input, holes, () => {
        ctx.save();
        ctx.globalAlpha *= clamp01(cIn * 1.3);
        ctx.translate(cc.x, cc.y);
        ctx.scale(sc, sc);
        ctx.translate(-cc.x, -cc.y);
        drawCard(ctx, input, b.card!, {
          radius: 44,
          opacity: 0.82,
          rim: [p.primary, p.secondary],
          rimWidth: 4,
          sheen: 1.4,
        });
        ctx.restore();
      });
    }

    const text = (
      key: string,
      value: string,
      box: Rect,
      inAt: number,
      style: Omit<Parameters<typeof drawFitText>[3], 'key' | 'debug' | 'alpha'>,
      dy = 16,
    ) => {
      const k = tween(t, inAt, 0.5, easeOutExpo);
      if (k <= 0) return;
      drawFitText(
        ctx,
        value,
        { ...box, y: box.y + rise(k, dy) },
        {
          ...style,
          alpha: k,
          key,
          debug: input.debug,
        },
      );
    };

    text('finale.kicker', c.kicker, b.kicker!, T.kickerIn, {
      role: 'mono',
      weight: '500',
      maxSize: 30,
      minSize: FINALE_MIN_TEXT,
      maxLines: 1,
      tracking: 0.04,
      color: p.secondary,
      valign: 'middle',
    });
    text('finale.headline', c.headline, b.headline!, T.headlineIn, {
      role: 'display',
      weight: '700',
      maxSize: portrait ? 72 : 80,
      minSize: 36,
      maxLines: 2,
      lineHeight: 1.0,
      color: p.paper,
      valign: 'top',
    });
    // The plain year is already on the seal; show the label only when it says more
    // ("{year} so far · through …").
    if (c.yearLabel.trim() !== String(s.year)) {
      text('finale.yearLabel', c.yearLabel, b.yearLabel!, T.yearIn, {
        role: 'mono',
        weight: '500',
        maxSize: 30,
        minSize: FINALE_MIN_TEXT,
        maxLines: 2,
        color: p.paper64,
        valign: 'top',
      });
    }

    // Year on the seal's centre disc (the sticker is tilted −8°).
    const yIn = tween(t, T.sealYearIn, 0.4, easeOutBack);
    if (yIn > 0) {
      const yc = center(b.sealYear!);
      ctx.save();
      ctx.translate(yc.x, yc.y);
      ctx.rotate((-8 * Math.PI) / 180);
      ctx.scale(0.6 + 0.4 * yIn, 0.6 + 0.4 * yIn);
      ctx.translate(-yc.x, -yc.y);
      drawFitText(ctx, String(s.year), b.sealYear!, {
        role: 'display',
        weight: '800',
        maxSize: 48,
        minSize: FINALE_MIN_TEXT,
        maxLines: 1,
        lineHeight: 1,
        color: p.paper,
        alpha: clamp01(yIn),
        align: 'center',
        valign: 'middle',
        key: 'finale.sealYear',
        debug: input.debug,
      });
      ctx.restore();
    }

    // Stat grid.
    const labels: Record<CellKind, string> = {
      total: c.totalLabel,
      streak: c.streakLabel,
      language: c.languageLabel,
      stars: c.starsLabel,
    };
    const accent: Record<CellKind, string> = {
      total: p.primary,
      streak: p.secondary,
      language: s.languages.top[0] ? languageDisplayColors([s.languages.top[0].color])[0]! : p.volt,
      stars: p.volt,
    };
    l.cells.forEach((cell, i) => {
      const k = tween(t, T.cellsIn + i * T.cellStagger, 0.5, easeOutExpo);
      if (k <= 0) return;
      const dy = rise(k, 22);
      const box = { ...cell.box, y: cell.box.y + dy };
      ctx.save();
      ctx.globalAlpha *= k;
      drawCard(ctx, input, box, {
        radius: 26,
        opacity: 0.7,
        rim: [withAlpha(accent[cell.kind], 0.85), withAlpha(p.paper, 0.1)],
        rimWidth: 2,
      });
      ctx.restore();
      const value = { ...cell.value, y: cell.value.y + dy };
      if (cell.kind === 'language') {
        drawFitText(ctx, c.languageValue, value, {
          role: 'display',
          weight: '700',
          maxSize: 72,
          minSize: 30,
          maxLines: 3,
          lineHeight: 1.0,
          color: mixHex(p.paper, accent.language, 0.25),
          alpha: k,
          valign: 'middle',
          key: 'finale.languageValue',
          debug: input.debug,
        });
      } else {
        const n =
          cell.kind === 'total'
            ? s.totals.contributions
            : cell.kind === 'streak'
              ? s.streaks.longest.length
              : (s.topRepo?.stars ?? 0);
        drawFitCounter(ctx, n, value, {
          maxSize: 120,
          minSize: 40,
          color: cell.kind === 'stars' ? p.volt : p.paper,
          align: 'left',
          key: `finale.${cell.kind}`,
          input,
          progress: 1,
          alpha: k,
        });
      }
      drawFitText(
        ctx,
        labels[cell.kind],
        { ...cell.label, y: cell.label.y + dy },
        {
          role: 'mono',
          weight: '500',
          maxSize: 30,
          minSize: FINALE_MIN_TEXT,
          maxLines: 2,
          lineHeight: 1.1,
          color: p.paper64,
          alpha: k,
          valign: 'bottom',
          key: `finale.${cell.kind}Label`,
          debug: input.debug,
        },
      );
    });

    text('finale.archetypeName', c.archetypeName, b.archetypeName!, T.nameIn, {
      role: 'display',
      weight: '700',
      maxSize: 64,
      minSize: 32,
      maxLines: 2,
      lineHeight: 1.0,
      color: mixHex(p.paper, p.archetype[1], 0.3),
      valign: 'middle',
    });
    text('finale.signoff', c.signoff, b.signoff!, T.signoffIn, {
      role: 'sans',
      weight: '500',
      maxSize: 40,
      minSize: FINALE_MIN_TEXT,
      maxLines: 2,
      color: p.paper,
      valign: 'top',
    });
    text('finale.cta', c.cta, b.cta!, T.ctaIn, {
      role: 'sans',
      weight: '600',
      maxSize: 36,
      minSize: FINALE_MIN_TEXT,
      maxLines: 2,
      color: p.secondary,
      valign: 'top',
    });

    // Watermark: stamps in on the cue.
    const wm = finaleWatermark(t, input.variant);
    if (wm.alpha > 0) {
      const box = b.watermark!;
      const wc = center(box);
      const sc = 1.12 - 0.12 * wm.settle;
      ctx.save();
      ctx.translate(wc.x, wc.y);
      ctx.scale(sc, sc);
      ctx.translate(-wc.x, -wc.y);
      drawFitText(ctx, c.watermark, box, {
        role: 'mono',
        weight: '500',
        maxSize: 34,
        minSize: FINALE_MIN_TEXT,
        maxLines: 2,
        lineHeight: 1.15,
        tracking: 0.02,
        color: p.paper,
        alpha: wm.alpha,
        align: 'center',
        valign: 'middle',
        key: 'finale.watermark',
        debug: input.debug,
      });
      ctx.restore();
    }
  },

  lottie: {
    assets: (input) => [
      stickerAsset('seal', input.tone),
      badgeAsset(input.palette.archetypeId, input.tone),
    ],
    frameAt(f) {
      const T = FINALE_TIMING;
      const seal = stickerAsset('seal', f.input.tone);
      const badge = badgeAsset(f.input.palette.archetypeId, f.input.tone);
      const sealMeta = lottieMeta(seal.id);
      const badgeMeta = lottieMeta(badge.id);
      const out: LottiePlacement[] = [];
      if (sealMeta && f.tLocal >= T.sealIn) {
        out.push({
          asset: seal.id,
          frame: lottieFrame(sealMeta, f.tLocal, T.sealIn),
          rect: f.layout.boxes.seal!,
        });
      }
      const k = tween(f.tLocal, T.badgeIn, 0.5, easeOutExpo);
      if (badgeMeta && k > 0) {
        // The badge already assembled in scene 6: show its settled pose.
        out.push({
          asset: badge.id,
          frame: badgeMeta.frames - 1,
          rect: f.layout.boxes.badge!,
          opacity: k,
        });
      }
      return out;
    },
  },

  gpu: {
    setup(gpu, input) {
      const p = input.palette;
      const scene = new gpu.three.Scene();
      const bg = gpu.objects.flowBackground({ colors: p.scenes.finale, salt: 7, veins: 0.6 });
      const confetti = gpu.objects.confetti({
        area: rect(0, 0, input.layout.w, input.layout.h),
        start: FINALE_TIMING.confetti,
        count: 120,
        spread: 1.6,
        colors: confettiColors(input),
        size: [12, 20],
        fall: 380,
      });
      scene.add(bg.object, confetti.object);
      return { scene, bg, confetti } satisfies FinaleGpu;
    },
    update(gpu, state, f) {
      const s = state as FinaleGpu;
      const t = f.tLocal;
      s.bg.update({ t, intensity: 0.72 });
      s.confetti.update({ t, opacity: 0.8 });
      gpu.render(s.scene);
    },
    dispose(_gpu, state) {
      const s = state as FinaleGpu;
      s.bg.dispose();
      s.confetti.dispose();
    },
  },
};
