/**
 * Scene 6 · Archetype (27.0–31.0 s; 9.0–13.0 s in the 16 s low-activity story, plan §5.4).
 *
 * - **Hit (tLocal 0 = the 27.0 s / 9.0 s cue):** the post pass's chromatic-split
 *   "impact frame" (A/B, `impactAfterglow`) plus a white flash on every tier; Tier C adds
 *   2D RGB-split glows and glitch bands as its stand-in. A GPU particle burst fires from
 *   the badge (2D sparks on Tier C).
 * - **Lottie:** the archetype badge (`{archetype}-{tone}`) assembles from the hit (2.0 s,
 *   holding from frame 40) on the archetype duotone.
 * - **Type:** kicker → the title slams in with overshoot → the one-line Clean/Roast blurb
 *   → the "why this badge" line.
 *
 * 9:16: centred badge, type below. 16:9: badge left, copy right.
 */
import { clamp01, easeOutBack, easeOutExpo, lerp, tween } from '../easing';
import { impactAfterglow } from '../gpu/transitions';
import { safeRect } from '../layout';
import { badgeAsset, lottieMeta } from '../lottie/assets';
import { mixHex, withAlpha } from '../palette';
import { drawFitText } from '../primitives';
import type {
  Ctx2D,
  GpuHandle,
  LayoutSpec,
  Rect,
  RenderInput,
  SceneLayout,
  SceneModule,
} from '../types';
import type { FlowBackground, Particles } from '../gpu/objects';
import { center, drawSparks, glow, paintFlow, rect, rise, slotsOf } from './_shared/a-kit';

/** Scene-local timing (seconds); 0 is the hit. */
export const ARCHETYPE_TIMING = Object.freeze({
  hit: 0,
  flash: 0.3,
  kickerIn: 0.05,
  badgeIn: 0,
  titleIn: 0.22,
  titleDur: 0.42,
  blurbIn: 0.7,
  whyIn: 1.2,
});

/** Strength 0–1 of the impact frame at `tLocal` (1 on the hit frame, 0 after 0.3 s). */
export function archetypeHit(tLocal: number): number {
  return impactAfterglow('archetype', tLocal);
}

/** Title slam: `{ scale, alpha }` (scale overshoots below 1 and settles at 1). */
export function archetypeTitle(tLocal: number): { scale: number; alpha: number } {
  const T = ARCHETYPE_TIMING;
  const k = tween(tLocal, T.titleIn, T.titleDur);
  return { scale: lerp(1.9, 1, easeOutBack(k, 1.8)), alpha: clamp01(k * 3) };
}

/** Badge animation frame (plays once from the hit, holds from frame 40; 60 frames). */
export function archetypeBadgeFrame(tLocal: number): number {
  return Math.min(59, Math.max(0, Math.round((tLocal - ARCHETYPE_TIMING.badgeIn) * 30)));
}

export interface ArchetypeLayout extends SceneLayout {
  readonly boxes: {
    readonly kicker: Rect;
    readonly badge: Rect;
    readonly title: Rect;
    readonly blurb: Rect;
    readonly why: Rect;
  };
  readonly align: 'center' | 'left';
}

export function archetypeLayout(spec: LayoutSpec): ArchetypeLayout {
  const s = safeRect(spec);
  if (spec.orientation === 'portrait') {
    const side = 560;
    return {
      boxes: {
        kicker: rect(s.x, 262, s.w, 48),
        badge: rect(s.x + (s.w - side) / 2, 324, side, side),
        title: rect(s.x, 904, s.w, 220),
        blurb: rect(s.x + 24, 1144, s.w - 48, 172),
        why: rect(s.x + 40, 1340, s.w - 80, 200),
      },
      align: 'center',
    };
  }
  const side = 720;
  const rx = 920;
  const rw = s.x + s.w - rx;
  return {
    boxes: {
      kicker: rect(rx, 196, rw, 44),
      badge: rect(s.x + 56, 540 - side / 2, side, side),
      title: rect(rx, 252, rw, 260),
      blurb: rect(rx, 536, rw - 36, 180),
      why: rect(rx, 740, rw - 36, 200),
    },
    align: 'left',
  };
}

/** Badge rect with a small punch on the hit. */
function badgeRect(l: ArchetypeLayout, t: number): Rect {
  const b = l.boxes.badge;
  const s = 1 + 0.06 * archetypeHit(t);
  const c = center(b);
  return { x: c.x - (b.w * s) / 2, y: c.y - (b.h * s) / 2, w: b.w * s, h: b.h * s };
}

/** Tier C: the RGB-split stand-in (offset duotone glows + glitch bands). */
function drawSplit2d(ctx: Ctx2D, input: RenderInput, l: ArchetypeLayout, k: number): void {
  if (k <= 0) return;
  const [a, b] = input.palette.archetype;
  const c = center(l.boxes.badge);
  const r = l.boxes.badge.w * 0.55;
  const d = 36 * k;
  glow(ctx, c.x - d, c.y, r, a, 0.5 * k);
  glow(ctx, c.x + d, c.y, r, b, 0.5 * k);
  const { w, h } = input.layout;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const bands = [0.18, 0.37, 0.52, 0.71, 0.86];
  bands.forEach((y, i) => {
    ctx.fillStyle = withAlpha(i % 2 ? a : b, 0.16 * k);
    ctx.fillRect((i % 2 ? d : -d) * 2, y * h, w, 10 + 14 * ((i * 7) % 3));
  });
  ctx.restore();
}

// ── GPU ───────────────────────────────────────────────────────────────

interface ArchetypeGpu {
  scene: InstanceType<GpuHandle['three']['Scene']>;
  bg: FlowBackground;
  burst: Particles;
}

export const archetype: SceneModule<ArchetypeLayout> = {
  id: 'archetype',
  // Badge settled (frame 40 = 1.33 s), title, blurb and "why" in (≤ 1.7 s).
  heroTime: 2.5,
  layout: (spec) => archetypeLayout(spec),

  draw2dBackground(ctx, input, t, l) {
    paintFlow(ctx, input, {
      colors: input.palette.archetype,
      t,
      intensity: 0.75 + 0.25 * tween(t, 0, 0.6, easeOutExpo),
      strength: 0.6,
      salt: 0x0b06,
    });
    const c = center(l.boxes.badge);
    const [a, b] = input.palette.archetype;
    const halo = tween(t, 0, 0.8, easeOutExpo);
    glow(ctx, c.x, c.y, l.boxes.badge.w * 0.75, a, 0.32 * halo);
    glow(ctx, c.x, c.y, l.boxes.badge.w * 0.5, b, 0.22 * halo);
    drawSplit2d(ctx, input, l, archetypeHit(t));
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + 0.3;
      drawSparks(
        ctx,
        input.seed,
        {
          time: ARCHETYPE_TIMING.hit,
          x: c.x + Math.cos(ang) * l.boxes.badge.w * 0.32,
          y: c.y + Math.sin(ang) * l.boxes.badge.w * 0.32,
          angle: ang,
          spread: 0.9,
          count: 6,
          speed: 1100,
          life: 0.9,
          gravity: 300,
          streak: 0.04,
          size: 7,
          colors: [input.palette.paper, a, b],
          salt: 0x0b60 + i,
        },
        t,
      );
    }
  },

  draw2d(ctx, input, t, l) {
    const c = slotsOf(input, 'archetype');
    if (!c) return;
    const p = input.palette;
    const b = l.boxes;
    const T = ARCHETYPE_TIMING;
    const align = l.align;

    const kIn = tween(t, T.kickerIn, 0.5, easeOutExpo);
    if (kIn > 0) {
      drawFitText(ctx, c.kicker, b.kicker, {
        role: 'mono',
        weight: '500',
        maxSize: 32,
        minSize: 20,
        maxLines: 1,
        tracking: 0.04,
        color: p.paper,
        alpha: kIn,
        align,
        valign: 'middle',
        key: 'archetype.kicker',
        debug: input.debug,
      });
    }

    const slam = archetypeTitle(t);
    if (slam.alpha > 0) {
      const tc = center(b.title);
      ctx.save();
      ctx.translate(tc.x, tc.y);
      ctx.scale(slam.scale, slam.scale);
      ctx.translate(-tc.x, -tc.y);
      const g = ctx.createLinearGradient(0, b.title.y, 0, b.title.y + b.title.h);
      g.addColorStop(0, p.paper);
      g.addColorStop(1, mixHex(p.paper, p.archetype[1], 0.45));
      drawFitText(ctx, c.title, b.title, {
        role: 'display',
        weight: '800',
        maxSize: input.layout.orientation === 'portrait' ? 132 : 150,
        minSize: 64,
        maxLines: 2,
        lineHeight: 0.98,
        color: g,
        alpha: slam.alpha,
        align,
        valign: 'middle',
        key: 'archetype.title',
        debug: input.debug,
      });
      ctx.restore();
    }

    const bIn = tween(t, T.blurbIn, 0.6, easeOutExpo);
    if (bIn > 0) {
      drawFitText(
        ctx,
        c.blurb,
        { ...b.blurb, y: b.blurb.y + rise(bIn, 18) },
        {
          role: 'sans',
          weight: '500',
          maxSize: 46,
          minSize: 30,
          maxLines: 3,
          color: p.paper,
          alpha: bIn,
          align,
          valign: 'top',
          key: 'archetype.blurb',
          debug: input.debug,
        },
      );
    }
    const wIn = tween(t, T.whyIn, 0.6, easeOutExpo);
    if (wIn > 0) {
      // Big enough to read on a phone (≈ 14 pt at 1080 px wide), a step below the blurb.
      drawFitText(ctx, c.why, b.why, {
        role: 'sans',
        weight: '500',
        maxSize: 40,
        minSize: 28,
        maxLines: 4,
        color: mixHex(p.paper, p.ink950, 0.22),
        alpha: wIn,
        align,
        valign: 'top',
        key: 'archetype.why',
        debug: input.debug,
      });
    }

    // The hit flash (every tier; A/B add the post-pass chromatic split on top).
    const hit = archetypeHit(t);
    if (hit > 0) {
      ctx.save();
      ctx.fillStyle = withAlpha(p.paper, 0.32 * hit);
      ctx.fillRect(0, 0, input.layout.w, input.layout.h);
      ctx.restore();
    }
  },

  lottie: {
    assets: (input) => [badgeAsset(input.palette.archetypeId, input.tone)],
    frameAt(f) {
      const ref = badgeAsset(f.input.palette.archetypeId, f.input.tone);
      if (!lottieMeta(ref.id)) return [];
      return [
        {
          asset: ref.id,
          frame: archetypeBadgeFrame(f.tLocal),
          rect: badgeRect(f.layout, f.tLocal),
        },
      ];
    },
  },

  gpu: {
    setup(gpu, input, l) {
      const p = input.palette;
      const scene = new gpu.three.Scene();
      const bg = gpu.objects.flowBackground({ colors: p.archetype, salt: 6, veins: 0.8 });
      const c = center(l.boxes.badge);
      const burst = gpu.objects.particles({
        bursts: Array.from({ length: 10 }, (_, i) => {
          const ang = (i / 10) * Math.PI * 2 + 0.3;
          return {
            time: ARCHETYPE_TIMING.hit,
            x: c.x + Math.cos(ang) * l.boxes.badge.w * 0.32,
            y: c.y + Math.sin(ang) * l.boxes.badge.w * 0.32,
            angle: ang,
            spread: 0.9,
            count: 18,
            speed: 1200,
            life: 1.0,
            gravity: 300,
            size: 11,
            colors: [p.paper, p.archetype[0], p.archetype[1]],
          };
        }),
        intensity: 1.4,
        salt: 6,
      });
      scene.add(bg.object, burst.object);
      return { scene, bg, burst } satisfies ArchetypeGpu;
    },
    update(gpu, state, f) {
      const s = state as ArchetypeGpu;
      const t = f.tLocal;
      s.bg.update({ t, intensity: 0.7 + 0.25 * tween(t, 0, 0.6, easeOutExpo) });
      s.burst.update({ t });
      gpu.render(s.scene);
    },
    dispose(_gpu, state) {
      const s = state as ArchetypeGpu;
      s.bg.dispose();
      s.burst.dispose();
    },
  },
};
