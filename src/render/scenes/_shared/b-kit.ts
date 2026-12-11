/**
 * Shared helpers for scenes 5–7 and the low-activity guide (P14): glassy cards, the
 * tile flip, star / check glyphs, the Tier C star shower and confetti. Pure apart from
 * drawing into the given context; worker-safe; no `Path2D` (so the same code runs on
 * the Node fake canvas used by unit tests).
 */
import { clamp01 } from '../../easing';
import { mixHex, withAlpha } from '../../palette';
import { createPrng, mixSeed } from '../../prng';
import { fillRoundRect, roundRect } from '../../primitives';
import type { Ctx2D, Rect, RenderInput } from '../../types';

// ── Cards ─────────────────────────────────────────────────────────────

export interface CardStyle {
  radius: number;
  /** Fill opacity of the ink body (default 0.78). */
  opacity?: number;
  /** Gradient rim `[from, to]` (diagonal). */
  rim?: readonly [string, string];
  rimWidth?: number;
  /** Inner top highlight strength (0 = none). */
  sheen?: number;
}

/** A glassy ink card with an optional gradient rim and a soft top sheen. */
export function drawCard(ctx: Ctx2D, input: RenderInput, r: Rect, s: CardStyle): void {
  const p = input.palette;
  fillRoundRect(ctx, r, s.radius, withAlpha(p.ink900, clamp01(s.opacity ?? 0.78)));
  if ((s.sheen ?? 0) > 0) {
    const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h * 0.6);
    g.addColorStop(0, withAlpha(p.paper, 0.07 * (s.sheen ?? 0)));
    g.addColorStop(1, withAlpha(p.paper, 0));
    fillRoundRect(ctx, r, s.radius, g);
  }
  if (s.rim) {
    const g = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
    g.addColorStop(0, s.rim[0]);
    g.addColorStop(1, s.rim[1]);
    ctx.beginPath();
    const w = s.rimWidth ?? 3;
    roundRect(ctx, r.x + w / 2, r.y + w / 2, r.w - w, r.h - w, Math.max(0, s.radius - w / 2));
    ctx.strokeStyle = g;
    ctx.lineWidth = w;
    ctx.stroke();
  }
}

/**
 * Run `draw` with a vertical card flip around the centre of `r`: `k` = 0 is edge-on,
 * 1 is flat (values above 1 overshoot slightly, capped at 1.08).
 */
export function withFlip(ctx: Ctx2D, r: Rect, k: number, draw: () => void): void {
  const sy = Math.max(0.001, Math.min(1.08, k));
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, sy);
  ctx.translate(-cx, -cy);
  draw();
  ctx.restore();
}

/** A circular cut-out (logical px). */
export interface Hole {
  x: number;
  y: number;
  r: number;
}

/**
 * Run `draw` clipped so it leaves `holes` untouched. Lottie (L1) is drawn *under* the
 * type layer, so a card drawn in `draw2d` must cut a hole where a sticker, badge or
 * icon sits on it, or the card's body would veil the animation.
 */
export function withHoles(
  ctx: Ctx2D,
  input: RenderInput,
  holes: readonly Hole[],
  draw: () => void,
): void {
  const live = holes.filter((h) => h.r > 0.5);
  if (live.length === 0) {
    draw();
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(-1, -1, input.layout.w + 2, input.layout.h + 2);
  for (const h of live) {
    ctx.moveTo(h.x + h.r, h.y);
    ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
  }
  ctx.clip('evenodd');
  draw();
  ctx.restore();
  // A faint socket ring so the cut-out reads as intentional.
  ctx.save();
  ctx.strokeStyle = withAlpha(input.palette.paper, 0.14);
  ctx.lineWidth = 2;
  for (const h of live) {
    ctx.beginPath();
    ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

// ── Glyphs ────────────────────────────────────────────────────────────

/** Add a `points`-pointed star to the current path. */
export function starPath(
  ctx: Ctx2D,
  x: number,
  y: number,
  r: number,
  inner = 0.45,
  points = 5,
  rot = -Math.PI / 2,
): void {
  const n = points * 2;
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    const rr = i % 2 === 0 ? r : r * inner;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/** A filled star. */
export function fillStar(
  ctx: Ctx2D,
  x: number,
  y: number,
  r: number,
  color: string,
  inner = 0.45,
  points = 5,
): void {
  ctx.beginPath();
  starPath(ctx, x, y, r, inner, points);
  ctx.fillStyle = color;
  ctx.fill();
}

/** A check mark drawn on with `k` 0 → 1 inside a `size` square centred at (x, y). */
export function drawCheck(
  ctx: Ctx2D,
  x: number,
  y: number,
  size: number,
  color: string,
  k: number,
): void {
  const p = clamp01(k);
  if (p <= 0) return;
  const a = { x: x - size * 0.3, y: y + size * 0.02 };
  const b = { x: x - size * 0.08, y: y + size * 0.24 };
  const c = { x: x + size * 0.32, y: y - size * 0.22 };
  const l1 = Math.hypot(b.x - a.x, b.y - a.y);
  const l2 = Math.hypot(c.x - b.x, c.y - b.y);
  const d = p * (l1 + l2);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, size * 0.13);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  if (d <= l1) {
    ctx.lineTo(a.x + ((b.x - a.x) * d) / l1, a.y + ((b.y - a.y) * d) / l1);
  } else {
    const e = (d - l1) / l2;
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(b.x + (c.x - b.x) * e, b.y + (c.y - b.y) * e);
  }
  ctx.stroke();
  ctx.restore();
}

// ── Star shower (Tier C stand-in for the GPU particle shower) ─────────

export interface StarShower {
  time: number;
  x: number;
  y: number;
  count: number;
  speed: number;
  life: number;
  colors: readonly string[];
  /** Centre direction, radians (default straight up). */
  angle?: number;
  /** Cone width, radians (default 1.4). */
  spread?: number;
  gravity?: number;
  drag?: number;
  /** Star radius, logical px (default 9). */
  size?: number;
  salt: number;
}

/** Additive analytic falling stars: closed-form positions, any frame in any order. */
export function drawStarShower(ctx: Ctx2D, seed: number, s: StarShower, t: number): void {
  const age = t - s.time;
  if (age < 0 || age > s.life) return;
  const prng = createPrng(mixSeed(seed, s.salt));
  const drag = s.drag ?? 1.6;
  const g = s.gravity ?? 900;
  const size = s.size ?? 9;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < s.count; i++) {
    const ang = (s.angle ?? -Math.PI / 2) + (prng.next() - 0.5) * (s.spread ?? 1.4);
    const v = s.speed * (0.4 + 0.6 * prng.next());
    const life = s.life * (0.65 + 0.35 * prng.next());
    const spin = (prng.next() - 0.5) * 6;
    const scale = 0.6 + 0.6 * prng.next();
    const color = s.colors[Math.floor(prng.next() * s.colors.length)] ?? '#FFFFFF';
    if (age > life) continue;
    const k = (1 - Math.exp(-drag * age)) / drag;
    const x = s.x + Math.cos(ang) * v * k;
    const y = s.y + Math.sin(ang) * v * k + 0.5 * g * age * age;
    const u = age / life;
    const alpha = Math.min(1, (1 - u) * 1.6);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(spin * age);
    fillStar(ctx, 0, 0, size * scale, withAlpha(color, alpha), 0.42, 4);
    ctx.restore();
  }
  ctx.restore();
}

// ── Confetti (Tier C stand-in for the GPU confetti) ───────────────────

export interface Confetti2d {
  area: Rect;
  start: number;
  count: number;
  /** Spawn window, seconds. */
  spread: number;
  /** Fall speed, px/s. */
  fall: number;
  colors: readonly string[];
  /** Piece size range, px. */
  size: readonly [number, number];
  opacity?: number;
  salt: number;
}

/** Falling, swaying, flipping paper quads (closed form). */
export function drawConfetti(ctx: Ctx2D, seed: number, c: Confetti2d, t: number): void {
  if (t < c.start) return;
  const prng = createPrng(mixSeed(seed, c.salt));
  const op = clamp01(c.opacity ?? 1);
  ctx.save();
  for (let i = 0; i < c.count; i++) {
    const x0 = c.area.x + prng.next() * c.area.w;
    const delay = prng.next() * c.spread;
    const v = c.fall * (0.7 + 0.6 * prng.next());
    const sway = 18 + prng.next() * 36;
    const swayF = 1.2 + prng.next() * 1.6;
    const flipF = 2 + prng.next() * 4;
    const rot0 = prng.next() * Math.PI * 2;
    const w = c.size[0] + prng.next() * (c.size[1] - c.size[0]);
    const color = c.colors[Math.floor(prng.next() * c.colors.length)] ?? '#FFFFFF';
    const age = t - c.start - delay;
    if (age < 0) continue;
    const y = c.area.y - 40 + v * age;
    if (y > c.area.y + c.area.h + 40) continue;
    const x = x0 + Math.sin(age * swayF + rot0) * sway;
    const flip = Math.cos(age * flipF + rot0);
    const fade = clamp01(age / 0.25);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot0 + age * 1.3);
    ctx.scale(1, Math.max(0.08, Math.abs(flip)));
    ctx.fillStyle = withAlpha(flip > 0 ? color : mixHex(color, '#000000', 0.35), op * fade * 0.9);
    ctx.fillRect(-w / 2, -w * 0.3, w, w * 0.6);
    ctx.restore();
  }
  ctx.restore();
}
