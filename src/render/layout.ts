/**
 * Logical frames for 9:16 and 16:9 (plan §2.5): sizes, Instagram/TikTok safe zones and
 * the 8 px grid. Pure and worker-safe.
 */
import type { Ratio } from '@/core/types';
import type { Insets, LayoutSpec, Rect } from './types';

/** 9:16 keeps key content between y = 250 and y = 1920 − 340 (Stories/Reels/TikTok UI). */
export const PORTRAIT_SAFE: Readonly<Insets> = Object.freeze({
  top: 250,
  right: 64,
  bottom: 340,
  left: 64,
});

/** 16:9 uses a uniform 64 px title-safe inset. */
export const LANDSCAPE_SAFE: Readonly<Insets> = Object.freeze({
  top: 64,
  right: 64,
  bottom: 64,
  left: 64,
});

/** Watermark baseline in 9:16 (inside the safe area, plan §2.5). */
export const PORTRAIT_WATERMARK_Y = 1540;

function spec(ratio: Ratio): LayoutSpec {
  const portrait = ratio === '9:16';
  const w = portrait ? 1080 : 1920;
  const h = portrait ? 1920 : 1080;
  return Object.freeze({
    ratio,
    w,
    h,
    safe: portrait ? PORTRAIT_SAFE : LANDSCAPE_SAFE,
    u: (Math.min(w, h) / 1080) * 8,
    orientation: portrait ? 'portrait' : 'landscape',
  });
}

const SPECS: Readonly<Record<Ratio, LayoutSpec>> = Object.freeze({
  '9:16': spec('9:16'),
  '16:9': spec('16:9'),
});

/** The (frozen, shared) spec for a ratio. */
export function layoutSpec(ratio: Ratio): LayoutSpec {
  return SPECS[ratio];
}

/** The content-safe rectangle of a spec. */
export function safeRect(s: LayoutSpec): Rect {
  return {
    x: s.safe.left,
    y: s.safe.top,
    w: s.w - s.safe.left - s.safe.right,
    h: s.h - s.safe.top - s.safe.bottom,
  };
}

/** `n` grid units in logical px. */
export function grid(s: LayoutSpec, n: number): number {
  return n * s.u;
}

/** Snap a logical value to the 8 px grid. */
export function snap(s: LayoutSpec, v: number): number {
  return Math.round(v / s.u) * s.u;
}

/** Whether `inner` lies fully inside `outer` (inclusive, with a sub-pixel tolerance). */
export function rectInside(inner: Rect, outer: Rect, eps = 0.5): boolean {
  return (
    inner.x >= outer.x - eps &&
    inner.y >= outer.y - eps &&
    inner.x + inner.w <= outer.x + outer.w + eps &&
    inner.y + inner.h <= outer.y + outer.h + eps
  );
}

/** Shrink a rect by `d` on every side (or by per-side insets). */
export function inset(r: Rect, d: number | Insets): Rect {
  const i = typeof d === 'number' ? { top: d, right: d, bottom: d, left: d } : d;
  return {
    x: r.x + i.left,
    y: r.y + i.top,
    w: Math.max(0, r.w - i.left - i.right),
    h: Math.max(0, r.h - i.top - i.bottom),
  };
}

/**
 * Split `r` into rows (portrait stacks) or columns (landscape) by weights, with `gap`
 * logical px between parts.
 */
export function split(
  r: Rect,
  direction: 'rows' | 'columns',
  weights: readonly number[],
  gap = 0,
): Rect[] {
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const along = direction === 'rows' ? r.h : r.w;
  const free = Math.max(0, along - gap * Math.max(0, weights.length - 1));
  const out: Rect[] = [];
  let cursor = direction === 'rows' ? r.y : r.x;
  for (const wgt of weights) {
    const size = (free * wgt) / total;
    out.push(
      direction === 'rows'
        ? { x: r.x, y: cursor, w: r.w, h: size }
        : { x: cursor, y: r.y, w: size, h: r.h },
    );
    cursor += size + gap;
  }
  return out;
}

/**
 * Output pixel size for a ratio at a given long edge (export rungs: 1920 → 1080×1920,
 * 1280 → 720×1280). Always even, as H.264 needs.
 */
export function outputSize(ratio: Ratio, longEdge: number): { w: number; h: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const long = even(longEdge);
  const short = even((longEdge * 9) / 16);
  return ratio === '9:16' ? { w: short, h: long } : { w: long, h: short };
}

/**
 * The uniform transform that fits a logical frame into an output of `outW × outH`
 * (contain, centered).
 */
export function fitTransform(
  s: LayoutSpec,
  outW: number,
  outH: number,
): { scale: number; dx: number; dy: number } {
  const scale = Math.min(outW / s.w, outH / s.h);
  return { scale, dx: (outW - s.w * scale) / 2, dy: (outH - s.h * scale) / 2 };
}
