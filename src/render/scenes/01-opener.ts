/**
 * Scene 1 · Opener (0.0–5.0 s; 0.0–3.0 s in the low-activity story, plan §5.4).
 *
 * - **L0 (GPU):** the flow gradient blooms from black; a rim-lit emblem (rotating
 *   duotone rim + halo) pops in around the avatar; on the 2.5 s beat a particle burst
 *   fires outward from the counter's edge (never over the digits).
 * - **Type:** kicker → `@handle` types on at 0.5 s → the contributions counter rolls
 *   1.0–2.5 s (easeOutQuart) and lands with a punch on the beat → label, caption and
 *   the year label ("{year} so far · through …" or "{year}").
 * - **Avatar:** drawn in the type layer on every tier (clipped disc). On GPU tiers it is
 *   dimmed a little so the post bloom doesn't wash a light avatar out.
 * - **Tier C:** a 2D flow field, a 2D rim + halo sprite and additive sparks.
 *
 * 9:16: avatar top third, number centre. 16:9: avatar + handle left, number right.
 */
import { formatNumber } from '@/core/copy';
import { clamp01, easeOutBack, easeOutCubic, easeOutExpo, tween } from '../easing';
import { safeRect } from '../layout';
import { mixHex, withAlpha } from '../palette';
import { drawFitText } from '../primitives';
import { CUES } from '../timeline';
import type {
  Ctx2D,
  GpuHandle,
  LayoutSpec,
  Rect,
  RenderInput,
  SceneLayout,
  SceneModule,
} from '../types';
import type { Emblem, FlowBackground, Particles } from '../gpu/objects';
import {
  bump,
  center,
  drawFitCounter,
  drawSparks,
  drawTypeOn,
  glow,
  paintFlow,
  rect,
  rise,
  scrim,
  slotsOf,
} from './_shared/a-kit';

/** Scene-local timing (seconds). The cues are global; the opener starts at 0. */
export const OPENER_TIMING = Object.freeze({
  bloom: 1.2,
  emblemIn: 0.1,
  kickerIn: 0.15,
  handle: CUES.handleTypeOn,
  handleDur: 0.45,
  counterStart: CUES.counterStart,
  counterLand: CUES.counterLand,
  labelIn: 1.0,
  captionIn: 1.25,
  yearIn: 0.35,
});

/** Counter roll progress (linear 0 → 1; the counter eases it with easeOutQuart). */
export function openerCounterProgress(tLocal: number): number {
  const { counterStart, counterLand } = OPENER_TIMING;
  return clamp01((tLocal - counterStart) / (counterLand - counterStart));
}

/** Flow-gradient bloom from (near) black: a faint field on frame 0, full by 1.2 s. */
export function openerBloom(tLocal: number): number {
  return 0.12 + 0.88 * tween(tLocal, 0, OPENER_TIMING.bloom, easeOutCubic);
}

/** Burst strength 0 → 1 → 0 (0 before the 2.5 s beat, > 0 from that frame on). */
export function openerBurst(tLocal: number): number {
  const age = tLocal - OPENER_TIMING.counterLand;
  if (age < 0 || age > 0.9) return 0;
  return 1 - age / 0.9;
}

/** One spark emitter on the counter's edge, aimed outward. */
export interface BurstEmitter {
  x: number;
  y: number;
  angle: number;
}

export interface OpenerLayout extends SceneLayout {
  readonly boxes: {
    readonly kicker: Rect;
    readonly avatar: Rect;
    readonly handle: Rect;
    readonly counter: Rect;
    readonly counterLabel: Rect;
    readonly caption: Rect;
    readonly yearLabel: Rect;
  };
  /** Emblem centre + radius (logical px). */
  readonly emblem: { x: number; y: number; r: number };
  readonly align: 'center' | 'left';
  /** Burst emitters around the (estimated) final counter outline. */
  readonly burst: readonly BurstEmitter[];
}

const BURST_EMITTERS = 12;

function burstEmitters(box: Rect, value: number, maxSize: number, align: 'center' | 'left') {
  // Estimate the final counter size the way `drawFitCounter` fits it (≈ 0.62 em per char).
  const chars = formatNumber(value).length;
  const size = Math.min(maxSize, box.h, box.w / (chars * 0.62));
  const w = Math.min(box.w, chars * 0.62 * size);
  const cx = align === 'center' ? box.x + box.w / 2 : box.x + w / 2;
  const cy = box.y + box.h / 2;
  const rx = w / 2 + 24;
  const ry = size * 0.5 + 16;
  return Array.from({ length: BURST_EMITTERS }, (_, i): BurstEmitter => {
    const a = (i / BURST_EMITTERS) * Math.PI * 2 + 0.26;
    return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry, angle: a };
  });
}

export function openerLayout(spec: LayoutSpec, input: RenderInput): OpenerLayout {
  const s = safeRect(spec);
  const value = input.stats.totals.contributions;
  if (spec.orientation === 'portrait') {
    const r = 160;
    const cx = s.x + s.w / 2;
    const emblem = { x: cx, y: 548, r };
    const counter = rect(s.x, 836, s.w, 290);
    return {
      boxes: {
        kicker: rect(s.x, 262, s.w, 64),
        avatar: rect(cx - r, emblem.y - r, 2 * r, 2 * r),
        handle: rect(s.x, 736, s.w, 84),
        counter,
        counterLabel: rect(s.x, 1136, s.w, 64),
        caption: rect(s.x + 40, 1240, s.w - 80, 118),
        yearLabel: rect(s.x, 1500, s.w, 48),
      },
      emblem,
      align: 'center',
      burst: burstEmitters(counter, value, 280, 'center'),
    };
  }
  const leftW = 760;
  const lx = s.x + 24;
  const rx = s.x + leftW + 96;
  const rw = s.x + s.w - rx;
  const r = 190;
  const emblem = { x: lx + leftW / 2 - 24, y: 400, r };
  const counter = rect(rx, 286, rw, 330);
  return {
    boxes: {
      kicker: rect(rx, 206, rw, 64),
      avatar: rect(emblem.x - r, emblem.y - r, 2 * r, 2 * r),
      handle: rect(lx, 640, leftW - 48, 84),
      counter,
      counterLabel: rect(rx, 628, rw, 64),
      caption: rect(rx, 724, rw, 118),
      yearLabel: rect(lx, 748, leftW - 48, 44),
    },
    emblem,
    align: 'left',
    burst: burstEmitters(counter, value, 300, 'left'),
  };
}

// ── Emblem ────────────────────────────────────────────────────────────

function emblemPop(t: number): { scale: number; intensity: number } {
  const k = tween(t, OPENER_TIMING.emblemIn, 0.6);
  return {
    scale: 0.55 + 0.45 * easeOutBack(k, 1.4),
    intensity: tween(t, OPENER_TIMING.emblemIn, 0.7, easeOutCubic),
  };
}

/** Tier C: halo sprites + rotating duotone rim (the GPU emblem's job on A/B). */
function drawRim2d(ctx: Ctx2D, input: RenderInput, l: OpenerLayout, t: number): void {
  const p = input.palette;
  const { x, y, r: r0 } = l.emblem;
  const { scale, intensity } = emblemPop(t);
  if (intensity <= 0.001) return;
  const r = r0 * scale;
  glow(ctx, x, y, r * 1.9, p.primary, 0.34 * intensity);
  glow(ctx, x, y, r * 1.35, p.secondary, 0.24 * intensity);
  ctx.save();
  ctx.globalAlpha = intensity;
  ctx.fillStyle = p.ink900;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  const a = t * 0.75;
  const g = ctx.createLinearGradient(
    x + Math.cos(a) * r,
    y + Math.sin(a) * r,
    x - Math.cos(a) * r,
    y - Math.sin(a) * r,
  );
  g.addColorStop(0, p.primary);
  g.addColorStop(1, p.secondary);
  ctx.strokeStyle = g;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(x, y, r + 4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** Every tier: the avatar disc (dimmed under the GPU bloom). */
function drawAvatar(ctx: Ctx2D, input: RenderInput, l: OpenerLayout, t: number): void {
  const avatar = input.assets.avatar;
  if (!avatar) return;
  const { x, y, r: r0 } = l.emblem;
  const { scale, intensity } = emblemPop(t);
  if (intensity <= 0.001) return;
  const r = r0 * scale;
  ctx.save();
  ctx.globalAlpha = intensity;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(avatar, x - r, y - r, r * 2, r * 2);
  if (input.tier !== 'C') {
    ctx.fillStyle = withAlpha(input.palette.ink950, 0.26);
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
}

function drawBurst2d(ctx: Ctx2D, input: RenderInput, l: OpenerLayout, t: number): void {
  const k = openerBurst(t);
  if (k <= 0) return;
  const p = input.palette;
  const c = center(l.boxes.counter);
  glow(ctx, c.x, c.y, 460, p.secondary, 0.22 * k);
  l.burst.forEach((e, i) =>
    drawSparks(
      ctx,
      input.seed,
      {
        time: OPENER_TIMING.counterLand,
        x: e.x,
        y: e.y,
        angle: e.angle,
        spread: 1.1,
        count: 7,
        speed: 800,
        streak: 0.035,
        life: 0.9,
        colors: [p.paper, p.secondary, p.volt],
        gravity: 420,
        size: 6,
        salt: 0x0b10 + i,
      },
      t,
    ),
  );
}

// ── GPU ───────────────────────────────────────────────────────────────

interface OpenerGpu {
  scene: InstanceType<GpuHandle['three']['Scene']>;
  bg: FlowBackground;
  emblem: Emblem;
  burst: Particles;
}

export const opener: SceneModule<OpenerLayout> = {
  id: 'opener',
  // The counter has landed (2.5 s) and the burst is flying. Before the low-activity
  // story's 2.6 s transition (the full story's is at 4.6 s); shared by both stories.
  heroTime: 2.58,
  layout: (spec, input) => openerLayout(spec, input),

  draw2dBackground(ctx, input, t, l) {
    paintFlow(ctx, input, {
      colors: input.palette.scenes.opener,
      t,
      intensity: openerBloom(t),
      salt: 0x0b00,
    });
    drawRim2d(ctx, input, l, t);
    drawBurst2d(ctx, input, l, t);
  },

  draw2d(ctx, input, t, l) {
    const c = slotsOf(input, 'opener');
    if (!c) return;
    const p = input.palette;
    const b = l.boxes;
    const align = l.align;
    const T = OPENER_TIMING;

    // Legibility: a soft ink scrim behind the kicker (the flow field peaks up there).
    scrim(ctx, input, rect(0, 0, input.layout.w, b.kicker.y + b.kicker.h + 90), 'top', 0.62);
    drawAvatar(ctx, input, l, t);

    // Kicker.
    const kIn = tween(t, T.kickerIn, 0.55, easeOutExpo);
    if (kIn > 0) {
      drawFitText(
        ctx,
        c.kicker,
        { ...b.kicker, y: b.kicker.y + rise(kIn, 18) },
        {
          role: 'sans',
          weight: '600',
          maxSize: 54,
          minSize: 30,
          maxLines: 1,
          color: p.paper,
          alpha: kIn,
          align,
          valign: 'middle',
          key: 'opener.kicker',
          debug: input.debug,
        },
      );
    }

    // @handle types on.
    const typed = tween(t, T.handle, T.handleDur);
    if (t >= T.handle) {
      drawTypeOn(
        ctx,
        c.handle,
        b.handle,
        {
          role: 'display',
          weight: '700',
          maxSize: 80,
          minSize: 34,
          maxLines: 1,
          color: p.paper,
          align,
          valign: 'middle',
          key: 'opener.handle',
          debug: input.debug,
          caret: typed < 1 ? p.secondary : undefined,
        },
        typed,
      );
    }

    // Counter: rolls 1.0 → 2.5 s, lands with a punch on the beat.
    const cIn = tween(t, T.counterStart - 0.12, 0.25, easeOutCubic);
    if (cIn > 0) {
      const punch = bump(t, T.counterLand, 0.28);
      const grad = ctx.createLinearGradient(0, b.counter.y, 0, b.counter.y + b.counter.h);
      grad.addColorStop(0, p.paper);
      grad.addColorStop(1, mixHex(p.paper, p.secondary, 0.35 + 0.4 * punch));
      drawFitCounter(ctx, input.stats.totals.contributions, b.counter, {
        maxSize: input.layout.orientation === 'portrait' ? 280 : 300,
        minSize: 96,
        color: grad,
        align,
        key: 'opener.counter',
        input,
        progress: openerCounterProgress(t),
        alpha: cIn,
        scale: 1 + 0.07 * punch,
      });
    }

    // Label, caption, year label.
    const lIn = tween(t, T.labelIn, 0.5, easeOutExpo);
    if (lIn > 0) {
      drawFitText(
        ctx,
        c.counterLabel,
        { ...b.counterLabel, y: b.counterLabel.y + rise(lIn, 14) },
        {
          role: 'sans',
          weight: '600',
          maxSize: 52,
          minSize: 30,
          maxLines: 1,
          color: p.paper64,
          alpha: lIn,
          align,
          valign: 'top',
          key: 'opener.counterLabel',
          debug: input.debug,
        },
      );
    }
    const capIn = tween(t, T.captionIn, 0.6, easeOutExpo);
    if (capIn > 0) {
      drawFitText(
        ctx,
        c.caption,
        { ...b.caption, y: b.caption.y + rise(capIn, 14) },
        {
          role: 'sans',
          weight: '500',
          maxSize: 44,
          minSize: 28,
          maxLines: 2,
          color: p.paper,
          alpha: capIn,
          align,
          valign: 'top',
          key: 'opener.caption',
          debug: input.debug,
        },
      );
    }
    const yIn = tween(t, T.yearIn, 0.6, easeOutExpo);
    if (yIn > 0) {
      drawFitText(ctx, c.yearLabel, b.yearLabel, {
        role: 'mono',
        weight: '500',
        maxSize: 30,
        minSize: 20,
        maxLines: 1,
        tracking: 0.04,
        color: withAlpha(p.secondary, 0.95),
        alpha: yIn,
        align,
        valign: 'middle',
        key: 'opener.yearLabel',
        debug: input.debug,
      });
    }
  },

  gpu: {
    setup(gpu, input, l) {
      const p = input.palette;
      const scene = new gpu.three.Scene();
      const bg = gpu.objects.flowBackground({ colors: p.scenes.opener, salt: 1 });
      const emblem = gpu.objects.emblem({
        x: l.emblem.x,
        y: l.emblem.y,
        radius: l.emblem.r,
        colors: [p.primary, p.secondary],
        avatar: null,
        fill: p.ink900,
        rim: 6,
        halo: l.emblem.r * 0.55,
      });
      const burst = gpu.objects.particles({
        bursts: l.burst.map((e) => ({
          time: OPENER_TIMING.counterLand,
          x: e.x,
          y: e.y,
          angle: e.angle,
          spread: 1.1,
          count: 22,
          speed: 1000,
          life: 1.0,
          gravity: 420,
          size: 11,
          colors: [p.paper, p.secondary, p.volt],
        })),
        intensity: 1.4,
      });
      scene.add(bg.object, emblem.object, burst.object);
      return { scene, bg, emblem, burst } satisfies OpenerGpu;
    },
    update(gpu, state, f) {
      const s = state as OpenerGpu;
      const t = f.tLocal;
      s.bg.update({ t, intensity: 0.72 * openerBloom(t) });
      s.emblem.update({ t, ...emblemPop(t) });
      s.burst.update({ t });
      gpu.render(s.scene);
    },
    dispose(_gpu, state) {
      const s = state as OpenerGpu;
      s.bg.dispose();
      s.emblem.dispose();
      s.burst.dispose();
    },
  },
};
