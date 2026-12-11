/**
 * `Path2D` icons (plan §2.5: no emoji in canvas). Original geometry on a 24 × 24 grid,
 * built from path commands (no third-party icon sets). Filled with the `evenodd` rule.
 * Paths are created lazily and cached per scope (`Path2D` exists in workers).
 */
import type { Ctx2D } from '../types';

export const ICON_NAMES = [
  'star',
  'flame',
  'commit',
  'pull-request',
  'merge',
  'review',
  'issue',
  'calendar',
  'code',
  'repo',
] as const;
export type IconName = (typeof ICON_NAMES)[number];

type Builder = (p: Path2D) => void;

const TAU = Math.PI * 2;

function ring(p: Path2D, cx: number, cy: number, r: number, w: number): void {
  p.moveTo(cx + r, cy);
  p.arc(cx, cy, r, 0, TAU);
  p.moveTo(cx + r - w, cy);
  p.arc(cx, cy, r - w, 0, TAU, true);
}

function bar(p: Path2D, x: number, y: number, w: number, h: number): void {
  p.rect(x, y, w, h);
}

const BUILDERS: Readonly<Record<IconName, Builder>> = {
  star: (p) => {
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? 11 : 4.6;
      const x = 12 + Math.cos(a) * r;
      const y = 12.6 + Math.sin(a) * r;
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
    }
    p.closePath();
  },
  flame: (p) => {
    p.moveTo(12, 1.5);
    p.bezierCurveTo(13.2, 5.6, 19.5, 8.4, 19.5, 14.6);
    p.bezierCurveTo(19.5, 19.2, 16.1, 22.5, 12, 22.5);
    p.bezierCurveTo(7.9, 22.5, 4.5, 19.2, 4.5, 14.8);
    p.bezierCurveTo(4.5, 11.4, 6.3, 9.3, 8, 7.6);
    p.bezierCurveTo(8.1, 10, 9.1, 11.4, 10.4, 11.9);
    p.bezierCurveTo(10, 8.4, 10.6, 4.6, 12, 1.5);
    p.closePath();
    // Inner tongue (cut out).
    p.moveTo(12, 12.2);
    p.bezierCurveTo(13.6, 14.4, 15.6, 15.6, 15.6, 18);
    p.bezierCurveTo(15.6, 19.8, 14, 21, 12, 21);
    p.bezierCurveTo(10, 21, 8.4, 19.8, 8.4, 18.1);
    p.bezierCurveTo(8.4, 16.3, 10.6, 15, 12, 12.2);
    p.closePath();
  },
  commit: (p) => {
    ring(p, 12, 12, 5, 2);
    bar(p, 1, 11, 6, 2);
    bar(p, 17, 11, 6, 2);
  },
  'pull-request': (p) => {
    ring(p, 6, 5, 3, 1.8);
    ring(p, 6, 19, 3, 1.8);
    ring(p, 18, 19, 3, 1.8);
    bar(p, 5.1, 8, 1.8, 8);
    bar(p, 17.1, 8.5, 1.8, 7.5);
    bar(p, 11, 5.6, 7.9, 1.8);
    // Arrow head.
    p.moveTo(10, 6.5);
    p.lineTo(13.5, 3.2);
    p.lineTo(13.5, 9.8);
    p.closePath();
  },
  merge: (p) => {
    ring(p, 6, 5, 3, 1.8);
    ring(p, 6, 19, 3, 1.8);
    ring(p, 18, 12, 3, 1.8);
    bar(p, 5.1, 8, 1.8, 8);
    bar(p, 9, 11.1, 6, 1.8);
  },
  review: (p) => {
    // Eye: almond outline + pupil.
    p.moveTo(1, 12);
    p.bezierCurveTo(4.5, 5.5, 19.5, 5.5, 23, 12);
    p.bezierCurveTo(19.5, 18.5, 4.5, 18.5, 1, 12);
    p.closePath();
    p.moveTo(3.4, 12);
    p.bezierCurveTo(6.6, 16.4, 17.4, 16.4, 20.6, 12);
    p.bezierCurveTo(17.4, 7.6, 6.6, 7.6, 3.4, 12);
    p.closePath();
    p.moveTo(15.2, 12);
    p.arc(12, 12, 3.2, 0, TAU);
  },
  issue: (p) => {
    ring(p, 12, 12, 10, 2);
    p.moveTo(14, 12);
    p.arc(12, 12, 2, 0, TAU);
  },
  calendar: (p) => {
    p.rect(2, 4, 20, 18);
    p.rect(4, 9, 16, 11);
    bar(p, 6, 1.5, 2, 4.5);
    bar(p, 16, 1.5, 2, 4.5);
    p.rect(6, 11, 3, 3);
    p.rect(10.5, 11, 3, 3);
    p.rect(15, 11, 3, 3);
    p.rect(6, 15.5, 3, 3);
    p.rect(10.5, 15.5, 3, 3);
  },
  code: (p) => {
    p.moveTo(8.5, 5);
    p.lineTo(10, 6.5);
    p.lineTo(4.5, 12);
    p.lineTo(10, 17.5);
    p.lineTo(8.5, 19);
    p.lineTo(1.5, 12);
    p.closePath();
    p.moveTo(15.5, 5);
    p.lineTo(22.5, 12);
    p.lineTo(15.5, 19);
    p.lineTo(14, 17.5);
    p.lineTo(19.5, 12);
    p.lineTo(14, 6.5);
    p.closePath();
  },
  repo: (p) => {
    p.rect(4, 2, 16, 20);
    p.rect(6, 4, 12, 13);
    bar(p, 8, 7, 8, 1.6);
    bar(p, 8, 10.5, 6, 1.6);
  },
};

const cache = new Map<IconName, Path2D>();

/** The icon's `Path2D` on the 24 × 24 grid. */
export function iconPath(name: IconName): Path2D {
  let p = cache.get(name);
  if (!p) {
    p = new Path2D();
    BUILDERS[name](p);
    cache.set(name, p);
  }
  return p;
}

/** Fill an icon with its top-left at `(x, y)` and an edge of `size` logical px. */
export function drawIcon(
  ctx: Ctx2D,
  name: IconName,
  x: number,
  y: number,
  size: number,
  color: string | CanvasGradient,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = color;
  ctx.fill(iconPath(name), 'evenodd');
  ctx.restore();
}
