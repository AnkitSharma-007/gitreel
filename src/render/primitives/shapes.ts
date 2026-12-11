/**
 * Shape and gradient helpers. `roundRect` falls back to `arcTo` where the native
 * method is missing (older Safari). Pure apart from drawing.
 */
import type { Ctx2D, Rect } from '../types';

export type Radii = number | readonly [number, number, number, number];

type WithRoundRect = Ctx2D & {
  roundRect?: (x: number, y: number, w: number, h: number, r: number | number[]) => void;
};

/** Add a rounded rectangle to the current path (does not begin or fill it). */
export function roundRect(
  ctx: Ctx2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: Radii = 0,
  forcePolyfill = false,
): void {
  const max = Math.min(w, h) / 2;
  const [tl, tr, br, bl] = (typeof r === 'number' ? [r, r, r, r] : r).map((v) =>
    Math.max(0, Math.min(max, v)),
  ) as [number, number, number, number];
  const native = (ctx as WithRoundRect).roundRect;
  if (!forcePolyfill && typeof native === 'function') {
    native.call(ctx, x, y, w, h, [tl, tr, br, bl]);
    return;
  }
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/** Fill a rounded rect with `style`. */
export function fillRoundRect(
  ctx: Ctx2D,
  r: Rect,
  radius: Radii,
  style: string | CanvasGradient | CanvasPattern,
): void {
  ctx.beginPath();
  roundRect(ctx, r.x, r.y, r.w, r.h, radius);
  ctx.fillStyle = style;
  ctx.fill();
}

/** Stroke a rounded rect. */
export function strokeRoundRect(
  ctx: Ctx2D,
  r: Rect,
  radius: Radii,
  style: string,
  width: number,
): void {
  ctx.beginPath();
  roundRect(ctx, r.x, r.y, r.w, r.h, radius);
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.stroke();
}

export type ColorStop = readonly [offset: number, color: string];

/** A linear gradient across `r` at `angleDeg` (0 = left→right, 90 = top→bottom). */
export function linearGradient(
  ctx: Ctx2D,
  r: Rect,
  angleDeg: number,
  stops: readonly ColorStop[],
): CanvasGradient {
  const a = (angleDeg * Math.PI) / 180;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  // Half-length so the gradient spans the rect's projection on the direction.
  const half = (Math.abs(Math.cos(a)) * r.w + Math.abs(Math.sin(a)) * r.h) / 2;
  const dx = Math.cos(a) * half;
  const dy = Math.sin(a) * half;
  const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  for (const [o, c] of stops) g.addColorStop(Math.min(1, Math.max(0, o)), c);
  return g;
}

/** A radial gradient centered at `(x, y)` with radius `r`. */
export function radialGradient(
  ctx: Ctx2D,
  x: number,
  y: number,
  r: number,
  stops: readonly ColorStop[],
): CanvasGradient {
  const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(0.0001, r));
  for (const [o, c] of stops) g.addColorStop(Math.min(1, Math.max(0, o)), c);
  return g;
}

/** Evenly spaced stops from a color list. */
export function evenStops(colors: readonly string[]): ColorStop[] {
  if (colors.length === 1)
    return [
      [0, colors[0]!],
      [1, colors[0]!],
    ];
  return colors.map((c, i) => [i / (colors.length - 1), c] as const);
}
