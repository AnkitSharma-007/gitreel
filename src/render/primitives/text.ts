/**
 * Text primitives for the type layer (plan §2.5, §5.3):
 * - `fitText`: shrink to `minSize` on one line → wrap to ≤ `maxLines` → report `overflow`;
 * - manual letter-spacing (`ctx.letterSpacing` is banned for Safari parity);
 * - `drawFitText`: fit + draw + report to the debug sink.
 *
 * Pure apart from drawing into the given context. Worker-safe.
 */
import { cssFont, type FontFaceSpec, type FontRole } from '../assets';
import type { Ctx2D, Rect, RenderDebugSink } from '../types';

/** The part of a 2D context `fitText` needs (lets unit tests pass a fake measurer). */
export interface TextMeasurer {
  font: string;
  measureText(text: string): { width: number };
}

export interface TextStyle {
  role: FontRole;
  weight: FontFaceSpec['weight'];
  /** Largest size to try, logical px. */
  maxSize: number;
  /** Smallest size before wrapping, logical px. Default `maxSize × 0.5`. */
  minSize?: number;
  /** Default 3. */
  maxLines?: number;
  /** Line height as a multiple of the size. Default 1.12. */
  lineHeight?: number;
  /** Tracking in em (e.g. 0.04 = +4%). Default 0. Ignored for RTL text. */
  tracking?: number;
}

export interface FitResult {
  text: string;
  lines: string[];
  /** Font size used, logical px. */
  size: number;
  /** `ctx.font` value. */
  font: string;
  /** Line advance, logical px. */
  lineHeight: number;
  /** Tracking, logical px. */
  trackingPx: number;
  /** Widest line, logical px. */
  width: number;
  /** `lines.length × lineHeight`. */
  height: number;
  rtl: boolean;
  /** True when the text did not fit even at `minSize` on `maxLines` lines (then ellipsized). */
  overflow: boolean;
}

const CJK = /[ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-￯]/u;
const STRONG_RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/u;
const ELLIPSIS = '…';

/** Whether the text's first strong character is right-to-left (Hebrew/Arabic …). */
export function isRtl(text: string): boolean {
  for (const ch of text) {
    if (STRONG_RTL.test(ch)) return true;
    if (/\p{L}/u.test(ch)) return false;
  }
  return false;
}

/** Code points (not UTF-16 units). */
function chars(s: string): string[] {
  return [...s];
}

/** Width of `text` at the measurer's current font, with manual tracking. */
export function trackedWidth(m: TextMeasurer, text: string, trackingPx: number): number {
  const n = chars(text).length;
  return m.measureText(text).width + (n > 1 ? trackingPx * (n - 1) : 0);
}

/**
 * Break opportunities: after a space (the space stays on the token), after `-`, `/`,
 * `_`, `.`, and around each CJK character.
 */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  for (const ch of text) {
    if (CJK.test(ch)) {
      if (cur) tokens.push(cur);
      tokens.push(ch);
      cur = '';
      continue;
    }
    cur += ch;
    if (ch === ' ' || ch === '-' || ch === '/' || ch === '_' || ch === '.') {
      tokens.push(cur);
      cur = '';
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

/** Greedy wrap at the measurer's current font. Over-long tokens break per character. */
export function wrapLines(
  m: TextMeasurer,
  text: string,
  maxWidth: number,
  trackingPx: number,
): string[] {
  const lines: string[] = [];
  let line = '';
  const fits = (s: string) => trackedWidth(m, s.trimEnd(), trackingPx) <= maxWidth;
  for (const token of tokenize(text)) {
    const candidate = line + token;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line) {
      lines.push(line.trimEnd());
      line = '';
    }
    if (fits(token)) {
      line = token;
      continue;
    }
    // Break a token wider than the box by code points.
    for (const ch of chars(token)) {
      if (line && !fits(line + ch)) {
        lines.push(line.trimEnd());
        line = '';
      }
      line += ch;
    }
  }
  if (line.trim() || lines.length === 0) lines.push(line.trimEnd());
  return lines;
}

/** Cut `line` (with `…`) so it fits `maxWidth`. */
export function ellipsize(
  m: TextMeasurer,
  line: string,
  maxWidth: number,
  trackingPx: number,
): string {
  if (trackedWidth(m, line, trackingPx) <= maxWidth) return line;
  const cs = chars(line);
  let lo = 0;
  let hi = cs.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const s = cs.slice(0, mid).join('').trimEnd() + ELLIPSIS;
    if (trackedWidth(m, s, trackingPx) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return cs.slice(0, lo).join('').trimEnd() + ELLIPSIS;
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Largest integer size in [lo, hi] for which `ok(size)` holds (monotone), or null. */
function largest(lo: number, hi: number, ok: (size: number) => boolean): number | null {
  let a = Math.ceil(lo);
  let b = Math.floor(hi);
  if (b < a) b = a;
  if (!ok(a)) return null;
  while (a < b) {
    const mid = Math.ceil((a + b) / 2);
    if (ok(mid)) a = mid;
    else b = mid - 1;
  }
  return a;
}

const caches = new WeakMap<object, Map<string, FitResult>>();
const CACHE_LIMIT = 256;

/**
 * Fit `text` into a `box` (only `w`/`h` matter). Order (plan, P08 brief): shrink from
 * `maxSize` towards `minSize` on one line; if that fails, wrap to ≤ `maxLines` lines at
 * the largest size that fits; if that fails too, wrap at `minSize`, cut to `maxLines`
 * with an ellipsis and set `overflow`.
 *
 * Results are cached per measurer (same inputs → same result). Leaves `m.font` set to
 * the chosen font.
 */
export function fitText(
  m: TextMeasurer,
  text: string,
  box: Pick<Rect, 'w' | 'h'>,
  style: TextStyle,
): FitResult {
  const clean = normalize(text);
  const maxSize = Math.max(1, style.maxSize);
  const minSize = Math.min(maxSize, Math.max(1, style.minSize ?? maxSize * 0.5));
  const maxLines = Math.max(1, style.maxLines ?? 3);
  const lh = style.lineHeight ?? 1.12;
  const rtl = isRtl(clean);
  const tracking = rtl ? 0 : (style.tracking ?? 0);

  const key = [
    clean,
    box.w,
    box.h,
    style.role,
    style.weight,
    maxSize,
    minSize,
    maxLines,
    lh,
    tracking,
  ].join('\u0000');
  let cache = caches.get(m);
  if (!cache) {
    cache = new Map();
    caches.set(m, cache);
  }
  const hit = cache.get(key);
  if (hit) {
    m.font = hit.font;
    return hit;
  }

  const at = (size: number) => {
    const font = cssFont(style.role, size, style.weight);
    m.font = font;
    return { font, trackingPx: tracking * size, lineHeight: size * lh };
  };
  const result = (size: number, lines: string[], overflow: boolean): FitResult => {
    const { font, trackingPx, lineHeight } = at(size);
    const width = Math.max(0, ...lines.map((l) => trackedWidth(m, l, trackingPx)));
    return {
      text: clean,
      lines,
      size,
      font,
      lineHeight,
      trackingPx,
      width,
      height: lines.length * lineHeight,
      rtl,
      overflow,
    };
  };

  let out: FitResult;
  const single = largest(minSize, maxSize, (size) => {
    const { trackingPx, lineHeight } = at(size);
    return lineHeight <= box.h && trackedWidth(m, clean, trackingPx) <= box.w;
  });
  if (single != null) {
    out = result(single, [clean], false);
  } else {
    const wrapped =
      maxLines > 1
        ? largest(minSize, maxSize, (size) => {
            const { trackingPx, lineHeight } = at(size);
            const lines = wrapLines(m, clean, box.w, trackingPx);
            return lines.length <= maxLines && lines.length * lineHeight <= box.h;
          })
        : null;
    if (wrapped != null) {
      const { trackingPx } = at(wrapped);
      out = result(wrapped, wrapLines(m, clean, box.w, trackingPx), false);
    } else {
      const { trackingPx, lineHeight } = at(minSize);
      const all = wrapLines(m, clean, box.w, trackingPx);
      const fitLines = Math.max(1, Math.min(maxLines, Math.floor(box.h / lineHeight)));
      const kept = all.slice(0, fitLines);
      const last = kept.length - 1;
      kept[last] = ellipsize(
        m,
        all.length > fitLines ? `${kept[last]}${ELLIPSIS}` : kept[last]!,
        box.w,
        trackingPx,
      );
      out = result(minSize, kept, true);
    }
  }

  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, out);
  m.font = out.font;
  return out;
}

/** Draw `text` with manual tracking at baseline-agnostic `(x, y)` (textAlign left). */
export function drawTracked(
  ctx: Ctx2D,
  text: string,
  x: number,
  y: number,
  trackingPx: number,
): void {
  if (!trackingPx) {
    ctx.fillText(text, x, y);
    return;
  }
  const cs = chars(text);
  let prefix = '';
  for (let i = 0; i < cs.length; i++) {
    ctx.fillText(cs[i]!, x + ctx.measureText(prefix).width + i * trackingPx, y);
    prefix += cs[i];
  }
}

export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';

export interface DrawTextOptions extends TextStyle {
  color: string | CanvasGradient | CanvasPattern;
  align?: HAlign;
  valign?: VAlign;
  /** Report key for the debug sink (e.g. `opener.kicker`). */
  key?: string;
  debug?: RenderDebugSink;
  /** 0–1 multiplied into `globalAlpha`. */
  alpha?: number;
}

/** Where the lines of a fit land inside `box`. */
export function textBounds(
  fit: FitResult,
  box: Rect,
  align: HAlign = 'left',
  valign: VAlign = 'top',
): Rect {
  const x =
    align === 'left'
      ? box.x
      : align === 'right'
        ? box.x + box.w - fit.width
        : box.x + (box.w - fit.width) / 2;
  const y =
    valign === 'top'
      ? box.y
      : valign === 'bottom'
        ? box.y + box.h - fit.height
        : box.y + (box.h - fit.height) / 2;
  return { x, y, w: fit.width, h: fit.height };
}

/** Fit, draw and report one text block. Returns the fit and the drawn bounds. */
export function drawFitText(
  ctx: Ctx2D,
  text: string,
  box: Rect,
  opts: DrawTextOptions,
): FitResult & { bounds: Rect } {
  const fit = fitText(ctx, text, box, opts);
  const align = opts.align ?? (fit.rtl ? 'right' : 'left');
  const bounds = textBounds(fit, box, align, opts.valign ?? 'top');
  ctx.save();
  ctx.font = fit.font;
  ctx.fillStyle = opts.color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.direction = fit.rtl ? 'rtl' : 'ltr';
  if (opts.alpha != null) ctx.globalAlpha *= Math.min(1, Math.max(0, opts.alpha));
  fit.lines.forEach((line, i) => {
    const w = trackedWidth(ctx, line, fit.trackingPx);
    const lx =
      align === 'left'
        ? bounds.x
        : align === 'right'
          ? bounds.x + bounds.w - w
          : bounds.x + (bounds.w - w) / 2;
    const ly = bounds.y + fit.lineHeight * (i + 0.5);
    if (fit.rtl) {
      ctx.textAlign = 'right';
      ctx.fillText(line, lx + w, ly);
    } else {
      drawTracked(ctx, line, lx, ly, fit.trackingPx);
    }
  });
  ctx.restore();
  opts.debug?.text?.({
    key: opts.key ?? fit.text.slice(0, 24),
    box,
    bounds,
    size: fit.size,
    lines: fit.lines.length,
    overflow: fit.overflow,
  });
  return { ...fit, bounds };
}
