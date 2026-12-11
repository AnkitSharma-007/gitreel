/**
 * Number primitives (plan §5.3): tabular digit runs (counters never jitter) and the
 * kinetic `counter` (an odometer-style digit roll). Pure apart from drawing.
 */
import { formatNumber } from '@/core/copy/context';
import { easeOutQuart, type Ease } from '../easing';
import type { Ctx2D } from '../types';
import type { TextMeasurer } from './text';

const DIGITS = '0123456789';

/** Width of the widest digit at the measurer's current font: the tabular cell. */
export function digitCellWidth(m: TextMeasurer): number {
  let w = 0;
  for (const d of DIGITS) w = Math.max(w, m.measureText(d).width);
  return w;
}

/** Width of `text` with every digit in a fixed cell (other characters measured). */
export function tabularWidth(m: TextMeasurer, text: string, cell = digitCellWidth(m)): number {
  let w = 0;
  for (const ch of text) w += DIGITS.includes(ch) ? cell : m.measureText(ch).width;
  return w;
}

/**
 * Draw `text` with tabular digits. `x` is the left, center or right edge per `align`;
 * `y` is used with the context's current `textBaseline`. Returns the drawn width.
 */
export function drawTabular(
  ctx: Ctx2D,
  text: string,
  x: number,
  y: number,
  align: 'left' | 'center' | 'right' = 'left',
): number {
  const cell = digitCellWidth(ctx);
  const total = tabularWidth(ctx, text, cell);
  let cx = align === 'left' ? x : align === 'right' ? x - total : x - total / 2;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'center';
  for (const ch of text) {
    const w = DIGITS.includes(ch) ? cell : ctx.measureText(ch).width;
    ctx.fillText(ch, cx + w / 2, y);
    cx += w;
  }
  ctx.textAlign = prevAlign;
  return total;
}

/** The value a counter shows at progress `p` (0→1) towards `target`. */
export function counterValue(target: number, p: number, ease: Ease = easeOutQuart): number {
  return Math.round(target * ease(p));
}

export interface CounterColumn {
  /** Digit shown (0–9). */
  digit: number;
  /** 0–1 roll towards the next digit. */
  roll: number;
  /** Hidden leading column. */
  hidden: boolean;
}

/**
 * Odometer state for a continuous value `v` with `columns` digit columns (index 0 =
 * most significant). The units column rolls continuously; higher columns roll only
 * while every lower column is passing 9 → 0.
 */
export function odometer(v: number, columns: number): CounterColumn[] {
  const value = Math.max(0, v);
  const out: CounterColumn[] = [];
  for (let c = 0; c < columns; c++) {
    const k = columns - 1 - c; // power of ten of this column
    const p = 10 ** k;
    const whole = Math.floor(value / p);
    const digit = whole % 10;
    const lower = value - whole * p; // 0 … p
    const roll = k === 0 ? value - Math.floor(value) : Math.max(0, Math.min(1, lower - (p - 1)));
    out.push({ digit, roll, hidden: k > 0 && whole === 0 && roll === 0 });
  }
  return out;
}

export interface CounterOptions {
  /** Final value. */
  target: number;
  /** 0→1 progress of the roll (already timed by the scene). */
  progress: number;
  ease?: Ease;
  /** Right/center/left edge per `align`. */
  x: number;
  /** Vertical center of the digits. */
  y: number;
  /** Line height of a digit (the roll distance), logical px. */
  lineHeight: number;
  align?: 'left' | 'center' | 'right';
  /** Roll digits (true) or just show `counterValue` (reduced motion). Default true. */
  roll?: boolean;
  /** Draw `,` group separators. Default true. */
  group?: boolean;
}

/**
 * Draw a kinetic counter with the context's current font and fill. The layout width is
 * that of the final value, so nothing shifts while it rolls. Returns that width.
 */
export function drawCounter(ctx: Ctx2D, o: CounterOptions): number {
  const ease = o.ease ?? easeOutQuart;
  const target = Math.max(0, Math.round(o.target));
  const finalText = o.group === false ? String(target) : formatNumber(target);
  const cell = digitCellWidth(ctx);
  const total = tabularWidth(ctx, finalText, cell);
  const left =
    o.align === 'right' || o.align == null
      ? o.x - total
      : o.align === 'center'
        ? o.x - total / 2
        : o.x;
  const p = Math.min(1, Math.max(0, o.progress));

  if (o.roll === false || p >= 1) {
    const shown = counterValue(target, p, ease);
    const text = o.group === false ? String(shown) : formatNumber(shown);
    const prev = ctx.textBaseline;
    ctx.textBaseline = 'middle';
    drawTabular(ctx, text, left + total, o.y, 'right');
    ctx.textBaseline = prev;
    return total;
  }

  const digitsCount = String(target).length;
  const cols = odometer(target * ease(p), digitsCount);
  const comma = o.group === false ? 0 : ctx.measureText(',').width;
  const prevAlign = ctx.textAlign;
  const prevBaseline = ctx.textBaseline;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let cx = left;
  cols.forEach((col, i) => {
    const k = digitsCount - 1 - i;
    if (!col.hidden) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx, o.y - o.lineHeight / 2, cell, o.lineHeight);
      ctx.clip();
      const dy = col.roll * o.lineHeight;
      ctx.fillText(String(col.digit), cx + cell / 2, o.y - dy);
      if (col.roll > 0)
        ctx.fillText(String((col.digit + 1) % 10), cx + cell / 2, o.y - dy + o.lineHeight);
      ctx.restore();
    }
    cx += cell;
    if (comma && k > 0 && k % 3 === 0) {
      const nextVisible = !col.hidden;
      if (nextVisible) ctx.fillText(',', cx + comma / 2, o.y);
      cx += comma;
    }
  });
  ctx.textAlign = prevAlign;
  ctx.textBaseline = prevBaseline;
  return total;
}
