/**
 * Scene 3 · Streak (11.0–16.0 s, plan §5.4).
 *
 * - **Type:** the longest-streak counter (with the Lottie flame), its label and range.
 * - **Trail:** a light trail draws the streak day by day through a two-row calendar
 *   (Jan–Jun over Jul–Dec), lighting each cell as the head passes; only the last two
 *   weeks behind the head carry the line, and it fades once the streak is drawn, so the
 *   settled frame shows the streak as lit days. It is drawn in the type layer on every
 *   tier, so on A/B the GPU post bloom makes it glow, and GPU sparks lift off the head
 *   as it travels.
 * - **Ring:** the weekday/weekend split sweeps in as a two-colour ring.
 * - **Roast line** lands exactly on the 13.5 s cue and holds for 2.5 s.
 *
 * 9:16: number top, trail, ring bottom. 16:9: number + trail left, ring right.
 */
import { formatPercent } from '@/core/copy';
import { clamp01, easeInOutCubic, easeOutCubic, easeOutExpo, tween } from '../easing';
import { safeRect } from '../layout';
import { iconAsset, lottieFrame, lottieMeta } from '../lottie/assets';
import { mixHex, withAlpha } from '../palette';
import { drawFitText, roundRect } from '../primitives';
import { CUES, SCENES } from '../timeline';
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
import {
  bump,
  dayIndex,
  drawFitCounter,
  drawSparks,
  glow,
  jan1Dow,
  paintFlow,
  rect,
  rise,
  slotsOf,
} from './_shared/a-kit';

const START = SCENES.full.find((s) => s.id === 'streak')!.start;
const HALF_WEEKS = 27;

/** Scene-local timing (seconds). */
export const STREAK_TIMING = Object.freeze({
  kickerIn: 0.05,
  counterStart: 0.15,
  counterDur: 0.8,
  labelIn: 0.35,
  trailStart: 0.5,
  trailDur: 1.6,
  ringStart: 1.4,
  ringDur: 0.7,
  splitIn: 1.55,
  /** The roast line lands (fully in) on the 13.5 s cue. */
  roastLand: CUES.roastLine - START,
  roastDur: 0.25,
});

/** Roast-line entrance 0 → 1: 0 until 0.25 s before the cue, exactly 1 from the cue frame. */
export function streakRoastLine(tLocal: number): number {
  const T = STREAK_TIMING;
  return tween(tLocal, T.roastLand - T.roastDur, T.roastDur, easeOutCubic);
}

/** Trail progress 0 → 1. */
export function streakTrail(tLocal: number): number {
  return tween(tLocal, STREAK_TIMING.trailStart, STREAK_TIMING.trailDur, easeInOutCubic);
}

/** Time at which the trail reaches progress `q` (inverse of `streakTrail`). */
function trailTime(q: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (easeInOutCubic(mid) < q) lo = mid;
    else hi = mid;
  }
  return STREAK_TIMING.trailStart + STREAK_TIMING.trailDur * hi;
}

interface CalCell {
  x: number;
  y: number;
  level: number;
  /** Calendar half: 0 = first 27 weeks (top row), 1 = the rest. */
  half: 0 | 1;
}

/** Days of trail drawn behind the head (two weeks); older streak days stay lit cells. */
const TAIL_DAYS = 14;

export interface StreakLayout extends SceneLayout {
  readonly boxes: {
    readonly kicker: Rect;
    readonly flame: Rect;
    readonly counter: Rect;
    readonly counterLabel: Rect;
    readonly range: Rect;
    readonly calendar: Rect;
    readonly ring: Rect;
    readonly ringValue: Rect;
    readonly split: Rect;
    readonly current: Rect;
    readonly roastLine: Rect;
  };
  readonly cells: readonly CalCell[];
  readonly cell: number;
  /** Streak day indices `[from, to]` (inclusive), or null. */
  readonly streak: readonly [number, number] | null;
}

function calendar(input: RenderInput, region: Rect): { cells: CalCell[]; cell: number } {
  const { counts, levels } = input.stats.calendar;
  const first = jan1Dow(input.stats.year);
  const n = counts.length;
  const halfGap = 22;
  const cell = Math.min(region.w / HALF_WEEKS, (region.h - halfGap) / 14);
  const gw = cell * HALF_WEEKS;
  const ox = region.x + (region.w - gw) / 2;
  const oy = region.y + (region.h - (14 * cell + halfGap)) / 2;
  const cells: CalCell[] = [];
  for (let i = 0; i < n; i++) {
    const col = Math.floor((first + i) / 7);
    const half = col < HALF_WEEKS ? 0 : 1;
    cells.push({
      x: ox + (col - half * HALF_WEEKS) * cell,
      y: oy + half * (7 * cell + halfGap) + ((first + i) % 7) * cell,
      level: levels[i] ?? 0,
      half,
    });
  }
  return { cells, cell };
}

export function streakLayout(spec: LayoutSpec, input: RenderInput): StreakLayout {
  const s = safeRect(spec);
  let boxes: StreakLayout['boxes'];
  if (spec.orientation === 'portrait') {
    const ring = rect(s.x, 1150, 236, 236);
    const tx = s.x + 268;
    boxes = {
      kicker: rect(s.x, 262, s.w, 44),
      flame: rect(s.x - 8, 318, 216, 216),
      counter: rect(s.x + 220, 312, s.w - 220, 236),
      counterLabel: rect(s.x, 560, s.w, 60),
      range: rect(s.x, 628, s.w, 44),
      calendar: rect(s.x, 700, s.w, 424),
      ring,
      ringValue: rect(ring.x + 52, ring.y + 78, ring.w - 104, 80),
      split: rect(tx, 1166, s.x + s.w - tx, 96),
      current: rect(tx, 1276, s.x + s.w - tx, 96),
      roastLine: rect(s.x, 1404, s.w, 172),
    };
  } else {
    const lw = 1000;
    const rx = s.x + lw + 96;
    const rw = s.x + s.w - rx;
    const ring = rect(rx + (rw - 360) / 2, 90, 360, 360);
    boxes = {
      kicker: rect(s.x, 84, lw, 40),
      flame: rect(s.x - 8, 136, 200, 200),
      counter: rect(s.x + 200, 132, lw - 200, 210),
      counterLabel: rect(s.x, 350, lw, 56),
      range: rect(s.x, 412, lw, 40),
      calendar: rect(s.x, 480, lw, 520),
      ring,
      ringValue: rect(ring.x + 80, ring.y + 125, ring.w - 160, 110),
      split: rect(rx, 476, rw, 80),
      current: rect(rx, 564, rw, 80),
      roastLine: rect(rx, 676, rw, 330),
    };
  }
  const { cells, cell } = calendar(input, boxes.calendar);
  const lg = input.stats.streaks.longest;
  let streak: readonly [number, number] | null = null;
  if (lg.length > 0 && lg.start && lg.end) {
    const a = Math.max(0, dayIndex(lg.start, input.stats.year));
    const b = Math.min(cells.length - 1, dayIndex(lg.end, input.stats.year));
    if (b >= a) streak = [a, b];
  }
  return { boxes, cells, cell, streak };
}

// ── Trail ─────────────────────────────────────────────────────────────

const mid = (l: StreakLayout, i: number) => {
  const c = l.cells[i]!;
  return { x: c.x + l.cell / 2, y: c.y + l.cell / 2 };
};

/** Head position of the trail at `t` (logical px), or null. */
function trailHead(l: StreakLayout, t: number): { x: number; y: number; f: number } | null {
  if (!l.streak) return null;
  const [a, b] = l.streak;
  const f = streakTrail(t) * (b - a);
  const i = Math.floor(f);
  const p0 = mid(l, a + i);
  const p1 = mid(l, Math.min(b, a + i + 1));
  const k = f - i;
  return { x: p0.x + (p1.x - p0.x) * k, y: p0.y + (p1.y - p0.y) * k, f };
}

function drawCalendar(ctx: Ctx2D, input: RenderInput, l: StreakLayout, t: number): void {
  const p = input.palette;
  const size = l.cell * 0.78;
  const off = (l.cell - size) / 2;
  const rad = size * 0.24;
  const enter = tween(t, 0.2, 0.5, easeOutExpo);
  if (enter <= 0) return;
  ctx.save();
  ctx.globalAlpha *= enter;
  for (let level = 0; level <= 4; level++) {
    ctx.beginPath();
    for (const c of l.cells)
      if (c.level === level) roundRect(ctx, c.x + off, c.y + off, size, size, rad);
    ctx.fillStyle = withAlpha(level === 0 ? p.ink700 : p.heat[level]!, level === 0 ? 0.5 : 0.42);
    ctx.fill();
  }
  ctx.restore();

  const head = trailHead(l, t);
  if (!l.streak || !head || streakTrail(t) <= 0) return;
  const [a] = l.streak;
  const lit = Math.floor(head.f + 1e-6);
  // Lit cells: solid volt with the grid gaps kept, so the streak reads as days (and the
  // post bloom has a colour to work with instead of blowing out to a white block).
  ctx.beginPath();
  for (let i = 0; i <= lit; i++) {
    const c = l.cells[a + i]!;
    roundRect(ctx, c.x + off, c.y + off, size, size, rad);
  }
  ctx.fillStyle = p.volt;
  ctx.fill();
  // The trail: a comet tail over the last two weeks behind the head, fading out once
  // the whole streak is drawn. It breaks between the two calendar halves.
  const tailAlpha =
    1 - tween(t, STREAK_TIMING.trailStart + STREAK_TIMING.trailDur, 0.5, easeOutCubic);
  if (tailAlpha > 0) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let i = Math.max(0, lit - TAIL_DAYS); i <= lit; i++) {
      const next = i < lit ? l.cells[a + i + 1]! : null;
      if (next && next.half !== l.cells[a + i]!.half) continue;
      // 1 at the head, 0 at the tail end.
      const k = clamp01(1 - (lit - i) / TAIL_DAYS) * tailAlpha;
      if (k <= 0) continue;
      const q0 = mid(l, a + i);
      const q1 = next ? mid(l, a + i + 1) : head;
      ctx.beginPath();
      ctx.moveTo(q0.x, q0.y);
      ctx.lineTo(q1.x, q1.y);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = withAlpha(p.secondary, 0.3 * k);
      ctx.lineWidth = l.cell * 0.5;
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = withAlpha(p.paper, 0.9 * k);
      ctx.lineWidth = Math.max(3, l.cell * 0.16);
      ctx.stroke();
    }
    ctx.restore();
  }
  const live = streakTrail(t) < 1 ? 1 : 0.55 + 0.45 * Math.cos((t - 1.7) * 6);
  glow(ctx, head.x, head.y, l.cell * 3.2, p.volt, 0.75 * live);
  glow(ctx, head.x, head.y, l.cell * 1.1, p.paper, 0.9 * live);
}

// ── Ring ──────────────────────────────────────────────────────────────

function drawRing(ctx: Ctx2D, input: RenderInput, l: StreakLayout, t: number): void {
  const p = input.palette;
  const r = l.boxes.ring;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const th = r.w * 0.11;
  const rad = r.w / 2 - th / 2 - 4;
  const sweep = tween(t, STREAK_TIMING.ringStart, STREAK_TIMING.ringDur, easeOutCubic);
  const enter = tween(t, STREAK_TIMING.ringStart - 0.15, 0.3, easeOutCubic);
  if (enter <= 0) return;
  const weekend = clamp01(input.stats.rhythm.weekendShare);
  const top = -Math.PI / 2;
  const full = Math.PI * 2 * sweep;
  ctx.save();
  ctx.globalAlpha *= enter;
  ctx.lineCap = 'butt';
  ctx.lineWidth = th;
  ctx.strokeStyle = withAlpha(p.ink700, 0.7);
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.stroke();
  const wd = Math.PI * 2 * (1 - weekend);
  const gap = weekend > 0 && weekend < 1 ? 0.05 : 0;
  if (full > 0) {
    ctx.strokeStyle = p.secondary;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, top, top + Math.max(0, Math.min(full, wd) - gap));
    ctx.stroke();
    if (full > wd) {
      ctx.strokeStyle = p.volt;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, top + wd, top + Math.min(full, Math.PI * 2) - gap);
      ctx.stroke();
    }
    const ang = top + full;
    glow(
      ctx,
      cx + Math.cos(ang) * rad,
      cy + Math.sin(ang) * rad,
      th * 2.4,
      p.paper,
      0.5 * (1 - sweep * 0.6),
    );
  }
  ctx.restore();
  drawFitText(ctx, formatPercent(weekend), l.boxes.ringValue, {
    role: 'display',
    weight: '800',
    maxSize: r.w * 0.24,
    minSize: 24,
    maxLines: 1,
    color: p.volt,
    alpha: tween(t, STREAK_TIMING.ringStart + 0.3, 0.4, easeOutExpo),
    align: 'center',
    valign: 'middle',
    key: 'streak.ringValue',
    debug: input.debug,
  });
}

// ── GPU ───────────────────────────────────────────────────────────────

interface StreakGpu {
  scene: InstanceType<GpuHandle['three']['Scene']>;
  bg: FlowBackground;
  sparks: Particles | null;
}

function trailBursts(input: RenderInput, l: StreakLayout) {
  if (!l.streak) return [];
  const [a, b] = l.streak;
  const n = Math.min(10, b - a + 1);
  const p = input.palette;
  return Array.from({ length: n }, (_, k) => {
    const q = n === 1 ? 1 : k / (n - 1);
    const pt = mid(l, a + Math.round(q * (b - a)));
    return {
      time: trailTime(q),
      x: pt.x,
      y: pt.y,
      count: 22,
      speed: 260,
      life: 1.1,
      gravity: -140,
      size: 10,
      colors: [p.volt, p.secondary, p.paper],
    };
  });
}

export const streak: SceneModule<StreakLayout> = {
  id: 'streak',
  // Roast line in (13.5 s) and held: 14.5 s global.
  heroTime: 3.5,
  layout: (spec, input) => streakLayout(spec, input),

  draw2dBackground(ctx, input, t, l) {
    paintFlow(ctx, input, {
      colors: input.palette.scenes.streak,
      t,
      strength: 0.4,
      salt: 0x0b03,
    });
    for (const b of trailBursts(input, l)) {
      drawSparks(
        ctx,
        input.seed,
        { ...b, count: 10, speed: 220, size: 5, salt: 0x0b30 + Math.round(b.time * 100) },
        t,
      );
    }
  },

  draw2d(ctx, input, t, l) {
    const c = slotsOf(input, 'streak');
    if (!c) return;
    const p = input.palette;
    const b = l.boxes;
    const T = STREAK_TIMING;
    const portrait = input.layout.orientation === 'portrait';

    const kIn = tween(t, T.kickerIn, 0.5, easeOutExpo);
    if (kIn > 0) {
      drawFitText(ctx, c.kicker, b.kicker, {
        role: 'mono',
        weight: '500',
        maxSize: 30,
        minSize: 20,
        maxLines: 1,
        tracking: 0.04,
        color: p.secondary,
        alpha: kIn,
        valign: 'middle',
        key: 'streak.kicker',
        debug: input.debug,
      });
    }
    const cIn = tween(t, T.counterStart - 0.1, 0.3, easeOutCubic);
    if (cIn > 0) {
      drawFitCounter(ctx, input.stats.streaks.longest.length, b.counter, {
        maxSize: portrait ? 230 : 210,
        minSize: 96,
        color: p.paper,
        align: 'left',
        key: 'streak.counter',
        input,
        progress: (t - T.counterStart) / T.counterDur,
        alpha: cIn,
        scale: 1 + 0.05 * bump(t, T.counterStart + T.counterDur, 0.25),
      });
    }
    const lIn = tween(t, T.labelIn, 0.5, easeOutExpo);
    if (lIn > 0) {
      drawFitText(
        ctx,
        c.counterLabel,
        { ...b.counterLabel, y: b.counterLabel.y + rise(lIn, 12) },
        {
          role: 'sans',
          weight: '600',
          maxSize: 50,
          minSize: 30,
          maxLines: 1,
          color: p.paper,
          alpha: lIn,
          valign: 'middle',
          key: 'streak.counterLabel',
          debug: input.debug,
        },
      );
      drawFitText(ctx, c.range, b.range, {
        role: 'mono',
        weight: '500',
        maxSize: 30,
        minSize: 20,
        maxLines: 1,
        tracking: 0.04,
        color: p.paper64,
        alpha: lIn,
        valign: 'middle',
        key: 'streak.range',
        debug: input.debug,
      });
    }

    drawCalendar(ctx, input, l, t);
    drawRing(ctx, input, l, t);

    const sIn = tween(t, T.splitIn, 0.5, easeOutExpo);
    if (sIn > 0) {
      drawFitText(
        ctx,
        c.split,
        { ...b.split, y: b.split.y + rise(sIn, 12) },
        {
          role: 'sans',
          weight: '600',
          maxSize: 40,
          minSize: 26,
          maxLines: 2,
          color: p.paper,
          alpha: sIn,
          valign: 'middle',
          key: 'streak.split',
          debug: input.debug,
        },
      );
      drawFitText(
        ctx,
        c.current,
        { ...b.current, y: b.current.y + rise(sIn, 12) },
        {
          role: 'sans',
          weight: '500',
          maxSize: 36,
          minSize: 24,
          maxLines: 2,
          color: p.paper64,
          alpha: sIn,
          valign: 'middle',
          key: 'streak.current',
          debug: input.debug,
        },
      );
    }

    const rIn = streakRoastLine(t);
    if (rIn > 0) {
      const r = b.roastLine;
      const flash = bump(t, T.roastLand, 0.3);
      const fit = drawFitText(
        ctx,
        c.roastLine,
        { x: r.x + 32, y: r.y + rise(rIn, 28), w: r.w - 32, h: r.h },
        {
          role: 'sans',
          weight: '600',
          maxSize: portrait ? 48 : 46,
          minSize: 28,
          maxLines: 3,
          lineHeight: 1.16,
          color: mixHex(p.paper, p.volt, 0.25 * flash),
          alpha: rIn,
          valign: 'middle',
          key: 'streak.roastLine',
          debug: input.debug,
        },
      );
      // Accent bar the height of the text block, flashing on the cue.
      const bar = { x: r.x, y: fit.bounds.y - 4, h: fit.bounds.h + 8 };
      ctx.save();
      ctx.fillStyle = withAlpha(p.primary, rIn);
      ctx.fillRect(bar.x, bar.y, 8, bar.h);
      ctx.restore();
      if (flash > 0) glow(ctx, bar.x + 4, bar.y + bar.h / 2, bar.h * 1.2, p.primary, 0.45 * flash);
    }
  },

  lottie: {
    assets: () => [iconAsset('flame')],
    frameAt(f) {
      const meta = lottieMeta('icon-flame');
      if (!meta || f.tLocal < 0.1) return [];
      return [
        {
          asset: 'icon-flame',
          frame: lottieFrame(meta, f.tLocal, 0.1),
          rect: f.layout.boxes.flame,
        },
      ];
    },
  },

  gpu: {
    setup(gpu, input, l) {
      const scene = new gpu.three.Scene();
      const bg = gpu.objects.flowBackground({
        colors: input.palette.scenes.streak,
        salt: 3,
        veins: 0.6,
      });
      scene.add(bg.object);
      const bursts = trailBursts(input, l);
      const sparks = bursts.length ? gpu.objects.particles({ bursts, intensity: 1.5 }) : null;
      if (sparks) scene.add(sparks.object);
      return { scene, bg, sparks } satisfies StreakGpu;
    },
    update(gpu, state, f) {
      const s = state as StreakGpu;
      const t = f.tLocal;
      s.bg.update({ t, intensity: 0.5 });
      s.sparks?.update({ t });
      gpu.render(s.scene);
    },
    dispose(_gpu, state) {
      const s = state as StreakGpu;
      s.bg.dispose();
      s.sparks?.dispose();
    },
  },
};
