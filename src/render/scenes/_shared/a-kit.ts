/**
 * Shared helpers for scenes 1–4 (P13): Lite flow background, additive glows, the
 * type-on reveal, fitted kinetic counters, calendar-cell geometry and legibility
 * scrims. Pure apart from drawing into the given context; worker-safe; no `Path2D`
 * (so the same code runs on the Node fake canvas used by unit tests).
 */
import { sceneCopy, formatNumber } from '@/core/copy';
import type { CopySceneId, SceneSlots } from '@/core/copy/types';
import { cssFont } from '../../assets';
import { clamp01, easeOutQuart, type Ease } from '../../easing';
import { withAlpha } from '../../palette';
import { createPrng, mixSeed } from '../../prng';
import {
  drawCounter,
  drawFitText,
  fitText,
  tabularWidth,
  textBounds,
  trackedWidth,
  type DrawTextOptions,
  type HAlign,
  type VAlign,
} from '../../primitives';
import type { Ctx2D, Rect, RenderInput } from '../../types';

// ── Copy ──────────────────────────────────────────────────────────────

/** The copy slots of scene `id` in this story (undefined when the scene isn't in it). */
export function slotsOf<S extends CopySceneId>(
  input: RenderInput,
  id: S,
): SceneSlots<S> | undefined {
  return sceneCopy(input.copy, id)?.slots as SceneSlots<S> | undefined;
}

// ── Geometry ──────────────────────────────────────────────────────────

export const center = (r: Rect): { x: number; y: number } => ({
  x: r.x + r.w / 2,
  y: r.y + r.h / 2,
});

export const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** A square of side `min(w, h) × k`, centered in `r`. */
export function squareIn(r: Rect, k = 1): Rect {
  const s = Math.min(r.w, r.h) * k;
  const c = center(r);
  return { x: c.x - s / 2, y: c.y - s / 2, w: s, h: s };
}

/** Clamp `r` (keeping its size) inside `bounds`. */
export function clampRect(r: Rect, bounds: Rect): Rect {
  const x = Math.min(Math.max(r.x, bounds.x), bounds.x + bounds.w - r.w);
  const y = Math.min(Math.max(r.y, bounds.y), bounds.y + bounds.h - r.h);
  return { x, y, w: r.w, h: r.h };
}

/** Day index (0 = Jan 1 of `year`) of a `YYYY-MM-DD` date (UTC). */
export function dayIndex(date: string, year: number): number {
  const [y = year, m = 1, d = 1] = date.slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(year, 0, 1)) / 86_400_000);
}

/** Weekday (0 = Sunday) of Jan 1 of `year` (UTC). */
export function jan1Dow(year: number): number {
  return new Date(Date.UTC(year, 0, 1)).getUTCDay();
}

// ── Motion helpers ────────────────────────────────────────────────────

/** A 0 → 1 → 0 bump of length `dur` starting at `start` (sine-shaped). */
export function bump(t: number, start: number, dur: number): number {
  if (t < start || t > start + dur) return 0;
  return Math.sin(Math.PI * clamp01((t - start) / dur));
}

/** Entrance offset: `dist` px when `k` = 0, 0 when `k` = 1. */
export const rise = (k: number, dist: number): number => (1 - clamp01(k)) * dist;

// ── Paint ─────────────────────────────────────────────────────────────

/** An additive soft glow (radial gradient sprite; Tier C stands in for bloom). */
export function glow(
  ctx: Ctx2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
): void {
  if (!(alpha > 0.002) || !(r > 0.5)) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, withAlpha(color, clamp01(alpha)));
  g.addColorStop(0.35, withAlpha(color, clamp01(alpha) * 0.45));
  g.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

export interface FlowPaint {
  /** `[from, to]` scene gradient. */
  colors: readonly [string, string];
  /** Scene-local seconds. */
  t: number;
  /** 0 = ink, 1 = full field (bloom from black). */
  intensity?: number;
  /** Seed salt so scenes differ. */
  salt: number;
  /** Peak blob opacity (default 0.62). */
  strength?: number;
}

/**
 * The Tier C stand-in for the GPU flow gradient: ink, three drifting colour fields
 * (seeded Lissajous paths) and a vignette. Paints the whole frame.
 */
export function paintFlow(ctx: Ctx2D, input: RenderInput, o: FlowPaint): void {
  const { w, h } = input.layout;
  const p = input.palette;
  const k = clamp01(o.intensity ?? 1);
  const strength = (o.strength ?? 0.62) * k;
  ctx.fillStyle = p.ink950;
  ctx.fillRect(0, 0, w, h);
  if (strength > 0.001) {
    const prng = createPrng(mixSeed(input.seed, o.salt));
    const big = Math.max(w, h);
    const blobs = [
      { color: o.colors[0], r: big * 0.78, a: 1 },
      { color: o.colors[1], r: big * 0.62, a: 0.85 },
      { color: o.colors[0], r: big * 0.45, a: 0.55 },
    ];
    for (const b of blobs) {
      const px = prng.next();
      const py = prng.next();
      const fx = 0.11 + prng.next() * 0.08;
      const fy = 0.09 + prng.next() * 0.08;
      const ph = prng.next() * Math.PI * 2;
      const x = w * (0.5 + 0.42 * Math.sin(ph + o.t * fx * 2 * Math.PI) * (px * 0.6 + 0.4));
      const y = h * (0.5 + 0.42 * Math.cos(ph * 1.3 + o.t * fy * 2 * Math.PI) * (py * 0.6 + 0.4));
      const g = ctx.createRadialGradient(x, y, 0, x, y, b.r);
      g.addColorStop(0, withAlpha(b.color, strength * b.a));
      g.addColorStop(0.55, withAlpha(b.color, strength * b.a * 0.32));
      g.addColorStop(1, withAlpha(b.color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
  }
  vignette(ctx, input, 0.78);
}

/** Darken the frame edges (both tiers use it on top of busy backgrounds). */
export function vignette(ctx: Ctx2D, input: RenderInput, amount: number): void {
  const { w, h } = input.layout;
  const r = Math.hypot(w, h) * 0.62;
  const g = ctx.createRadialGradient(w / 2, h / 2, r * 0.35, w / 2, h / 2, r);
  g.addColorStop(0, withAlpha(input.palette.ink950, 0));
  g.addColorStop(1, withAlpha(input.palette.ink950, clamp01(amount)));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** A vertical ink scrim over `r` (legibility over busy L0): `from` alpha at the edge. */
export function scrim(
  ctx: Ctx2D,
  input: RenderInput,
  r: Rect,
  edge: 'top' | 'bottom',
  alpha: number,
): void {
  const g =
    edge === 'top'
      ? ctx.createLinearGradient(0, r.y, 0, r.y + r.h)
      : ctx.createLinearGradient(0, r.y + r.h, 0, r.y);
  g.addColorStop(0, withAlpha(input.palette.ink950, clamp01(alpha)));
  g.addColorStop(0.6, withAlpha(input.palette.ink950, clamp01(alpha) * 0.45));
  g.addColorStop(1, withAlpha(input.palette.ink950, 0));
  ctx.fillStyle = g;
  ctx.fillRect(r.x, r.y, r.w, r.h);
}

// ── Text ──────────────────────────────────────────────────────────────

/**
 * Draw a fitted text block, revealing it character by character (`progress` 0 → 1)
 * behind a block caret. The fit is computed for the whole text, so the size never
 * changes while typing, and the full block is reported to the debug sink. Single-line
 * left-to-right text reveals per code point; anything else fades in.
 */
export function drawTypeOn(
  ctx: Ctx2D,
  text: string,
  box: Rect,
  opts: DrawTextOptions & { caret?: string },
  progress: number,
): Rect {
  const p = clamp01(progress);
  const fit = fitText(ctx, text, box, opts);
  const align: HAlign = opts.align ?? (fit.rtl ? 'right' : 'left');
  const bounds = textBounds(fit, box, align, opts.valign ?? 'top');
  if (fit.rtl || fit.lines.length !== 1 || p >= 1 || p <= 0) {
    ctx.save();
    if (p <= 0) ctx.globalAlpha = 0;
    else if (fit.rtl || fit.lines.length !== 1) ctx.globalAlpha *= p;
    drawFitText(ctx, text, box, opts);
    ctx.restore();
    return bounds;
  }
  const chars = [...fit.lines[0]!];
  const n = Math.max(1, Math.floor(p * chars.length + 1e-6));
  ctx.font = fit.font;
  const prefix = chars.slice(0, n).join('');
  const shown = trackedWidth(ctx, prefix, fit.trackingPx) + fit.trackingPx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(bounds.x - fit.size, bounds.y - fit.size, shown + fit.size, bounds.h + 2 * fit.size);
  ctx.clip();
  drawFitText(ctx, text, box, opts);
  ctx.restore();
  if (opts.caret) {
    ctx.save();
    ctx.fillStyle = opts.caret;
    if (opts.alpha != null) ctx.globalAlpha *= clamp01(opts.alpha);
    const cw = Math.max(2, fit.size * 0.08);
    ctx.fillRect(bounds.x + shown + fit.size * 0.06, bounds.y + fit.size * 0.12, cw, fit.size);
    ctx.restore();
  }
  return bounds;
}

export interface CounterStyle {
  maxSize: number;
  minSize: number;
  color: string | CanvasGradient;
  align?: HAlign;
  valign?: VAlign;
  weight?: '700' | '800';
  key: string;
  input: RenderInput;
  /** Roll progress 0 → 1 (linear; eased with `ease`). */
  progress: number;
  ease?: Ease;
  alpha?: number;
  /** Uniform scale around the counter's centre (landing punch). */
  scale?: number;
}

/**
 * A kinetic counter sized with `fitText` against its *final* value (so it never
 * resizes while rolling), drawn with tabular digits and reported to the debug sink.
 * Returns the bounds of the final value.
 */
export function drawFitCounter(ctx: Ctx2D, value: number, box: Rect, o: CounterStyle): Rect {
  const target = Math.max(0, Math.round(value));
  const text = formatNumber(target);
  const style = {
    role: 'display' as const,
    weight: o.weight ?? '800',
    maxSize: o.maxSize,
    minSize: o.minSize,
    maxLines: 1,
    lineHeight: 1,
  };
  const fit = fitText(ctx, text, box, style);
  let size = fit.size;
  ctx.font = cssFont('display', size, style.weight);
  let width = tabularWidth(ctx, text);
  if (width > box.w && width > 0) {
    size = Math.max(1, (size * box.w) / width);
    ctx.font = cssFont('display', size, style.weight);
    width = tabularWidth(ctx, text);
  }
  const align = o.align ?? 'center';
  const valign = o.valign ?? 'middle';
  const x =
    align === 'left'
      ? box.x
      : align === 'right'
        ? box.x + box.w - width
        : box.x + (box.w - width) / 2;
  const y =
    valign === 'top'
      ? box.y
      : valign === 'bottom'
        ? box.y + box.h - size
        : box.y + (box.h - size) / 2;
  const bounds = { x, y, w: width, h: size };
  const a = o.alpha ?? 1;
  if (a > 0.001) {
    ctx.save();
    const s = o.scale ?? 1;
    if (s !== 1) {
      const cx = x + width / 2;
      const cy = y + size / 2;
      ctx.translate(cx, cy);
      ctx.scale(s, s);
      ctx.translate(-cx, -cy);
    }
    ctx.globalAlpha *= clamp01(a);
    ctx.fillStyle = o.color;
    drawCounter(ctx, {
      target,
      progress: clamp01(o.progress),
      ease: o.ease ?? easeOutQuart,
      x,
      y: y + size / 2,
      lineHeight: size * 1.02,
      align: 'left',
    });
    ctx.restore();
  }
  o.input.debug?.text?.({
    key: o.key,
    box,
    bounds,
    size,
    lines: 1,
    overflow: fit.overflow,
  });
  return bounds;
}

// ── Sparks (Tier C stand-in for GPU particle bursts) ──────────────────

export interface SparkBurst {
  time: number;
  x: number;
  y: number;
  count: number;
  speed: number;
  life: number;
  colors: readonly string[];
  /** Streak length factor (0 = dots). Default 0.06 s of travel. */
  streak?: number;
  gravity?: number;
  drag?: number;
  size?: number;
  /** Centre direction, radians (default: all round). */
  angle?: number;
  /** Cone width, radians (default 2π). */
  spread?: number;
  salt: number;
}

/** Additive analytic sparks: closed-form positions, so any frame can be drawn in any order. */
export function drawSparks(ctx: Ctx2D, seed: number, b: SparkBurst, t: number): void {
  const age = t - b.time;
  if (age < 0 || age > b.life) return;
  const prng = createPrng(mixSeed(seed, b.salt));
  const drag = b.drag ?? 2.2;
  const g = b.gravity ?? 600;
  const streak = b.streak ?? 0.06;
  const size = b.size ?? 6;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (let i = 0; i < b.count; i++) {
    const ang = (b.angle ?? 0) + (prng.next() - 0.5) * (b.spread ?? Math.PI * 2);
    const v = b.speed * (0.35 + 0.65 * prng.next());
    const life = b.life * (0.6 + 0.4 * prng.next());
    const color = b.colors[Math.floor(prng.next() * b.colors.length)] ?? '#FFFFFF';
    if (age > life) continue;
    const pos = (a: number) => {
      const s = (1 - Math.exp(-drag * a)) / drag;
      return { x: b.x + Math.cos(ang) * v * s, y: b.y + Math.sin(ang) * v * s + 0.5 * g * a * a };
    };
    const u = age / life;
    const head = pos(age);
    const tail = pos(Math.max(0, age - streak));
    const alpha = (1 - u) * (1 - u);
    ctx.strokeStyle = withAlpha(color, alpha);
    ctx.lineWidth = size * (1 - 0.5 * u);
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(head.x + 0.01, head.y);
    ctx.stroke();
  }
  ctx.restore();
}
