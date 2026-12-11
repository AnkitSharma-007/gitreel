import { describe, expect, it } from 'vitest';

import { cssFont } from '@/render/assets';
import {
  ellipsize,
  fitText,
  isRtl,
  tokenize,
  trackedWidth,
  wrapLines,
  type TextStyle,
} from '@/render/primitives/text';
import { digitCellWidth, tabularWidth } from '@/render/primitives/numbers';
import { fakeMeasurer, fakeWidth } from './fake-canvas';

const display: TextStyle = {
  role: 'display',
  weight: '800',
  maxSize: 100,
  minSize: 50,
  maxLines: 3,
};

describe('fitText', () => {
  it('keeps short text on one line at the max size', () => {
    const m = fakeMeasurer();
    const r = fitText(m, 'Hi', { w: 900, h: 200 }, display);
    expect(r).toMatchObject({ lines: ['Hi'], size: 100, overflow: false });
    expect(m.font).toBe(cssFont('display', 100, '800'));
  });

  it('shrinks to the largest size that fits on one line before wrapping', () => {
    const m = fakeMeasurer();
    // 20 chars × 0.55 em: fits 900 px at ≤ 81 px.
    const r = fitText(m, 'abcdefghijklmnopqrst', { w: 900, h: 200 }, display);
    expect(r.lines).toHaveLength(1);
    expect(r.size).toBe(81);
    expect(r.width).toBeLessThanOrEqual(900);
    expect(r.overflow).toBe(false);
  });

  it('wraps to ≤ 3 lines once the min size is reached', () => {
    const m = fakeMeasurer();
    const text = 'You showed up on two hundred and fourteen days this year';
    const r = fitText(m, text, { w: 900, h: 400 }, display);
    expect(r.lines.length).toBeGreaterThan(1);
    expect(r.lines.length).toBeLessThanOrEqual(3);
    expect(r.size).toBeGreaterThanOrEqual(50);
    expect(r.overflow).toBe(false);
    for (const l of r.lines) expect(fakeWidth(l, r.font)).toBeLessThanOrEqual(900);
    expect(r.lines.join(' ')).toBe(text);
  });

  it('reports overflow and ellipsizes when 3 lines at the min size are not enough', () => {
    const m = fakeMeasurer();
    const text = 'word '.repeat(60).trim();
    const r = fitText(m, text, { w: 600, h: 400 }, display);
    expect(r.overflow).toBe(true);
    expect(r.size).toBe(50);
    expect(r.lines).toHaveLength(3);
    expect(r.lines[2]!.endsWith('…')).toBe(true);
    for (const l of r.lines) expect(fakeWidth(l, r.font)).toBeLessThanOrEqual(600);
  });

  it('reports overflow when the box is too short for even one line', () => {
    const r = fitText(fakeMeasurer(), 'Hello', { w: 900, h: 20 }, display);
    expect(r.overflow).toBe(true);
    expect(r.lines).toHaveLength(1);
  });

  it('fits a 60-character name without spaces by breaking it', () => {
    const name = 'a-very-long-github-display-name-that-keeps-going-and-going-x';
    expect([...name]).toHaveLength(60);
    const r = fitText(
      fakeMeasurer(),
      name,
      { w: 952, h: 360 },
      { ...display, maxSize: 112, minSize: 56 },
    );
    expect(r.overflow).toBe(false);
    expect(r.lines.length).toBeGreaterThan(1);
    expect(r.lines.join('')).toBe(name);
  });

  it('breaks CJK text between characters', () => {
    const name = '山田太郎のとても長い表示名です本当に長いです';
    const r = fitText(fakeMeasurer(), name, { w: 600, h: 400 }, { ...display, minSize: 60 });
    expect(r.lines.length).toBeGreaterThan(1);
    expect(r.lines.join('')).toBe(name);
    expect(r.overflow).toBe(false);
    expect(tokenize('山田 太郎')).toEqual(['山', '田', ' ', '太', '郎']);
  });

  it('detects RTL, ignores tracking for it, and still fits', () => {
    const name = 'محمد عبد الرحمن الشريف';
    expect(isRtl(name)).toBe(true);
    expect(isRtl('Ada Lovelace')).toBe(false);
    expect(isRtl('123 שלום')).toBe(true);
    const r = fitText(fakeMeasurer(), name, { w: 700, h: 300 }, { ...display, tracking: 0.1 });
    expect(r.rtl).toBe(true);
    expect(r.trackingPx).toBe(0);
    expect(r.overflow).toBe(false);
  });

  it('fits 7-digit numbers on one line', () => {
    const r = fitText(
      fakeMeasurer(),
      '1,234,567',
      { w: 952, h: 320 },
      { ...display, maxSize: 300, minSize: 120 },
    );
    expect(r.lines).toEqual(['1,234,567']);
    expect(r.overflow).toBe(false);
    expect(r.width).toBeLessThanOrEqual(952);
  });

  it('reports overflow for a 7-digit number in a box too narrow at the min size', () => {
    const r = fitText(
      fakeMeasurer(),
      '1234567',
      { w: 200, h: 320 },
      { ...display, maxSize: 300, minSize: 120, maxLines: 1 },
    );
    expect(r.overflow).toBe(true);
    expect(r.lines[0]!.endsWith('…')).toBe(true);
  });

  it('accounts for manual tracking', () => {
    const m = fakeMeasurer();
    m.font = cssFont('mono', 20, '500');
    expect(trackedWidth(m, 'abcd', 2)).toBeCloseTo(fakeWidth('abcd', m.font) + 6);
    const plain = fitText(
      m,
      'LABEL TEXT',
      { w: 250, h: 50 },
      { role: 'mono', weight: '500', maxSize: 40, minSize: 10 },
    );
    const tracked = fitText(
      m,
      'LABEL TEXT',
      { w: 250, h: 50 },
      { role: 'mono', weight: '500', maxSize: 40, minSize: 10, tracking: 0.2 },
    );
    expect(tracked.size).toBeLessThan(plain.size);
  });

  it('is deterministic and cached', () => {
    const m = fakeMeasurer();
    const a = fitText(m, 'Same text, same box', { w: 400, h: 300 }, display);
    const b = fitText(m, 'Same text, same box', { w: 400, h: 300 }, display);
    expect(b).toBe(a);
    expect(fitText(fakeMeasurer(), 'Same text, same box', { w: 400, h: 300 }, display)).toEqual(a);
  });

  it('collapses whitespace', () => {
    expect(fitText(fakeMeasurer(), '  a \n  b  ', { w: 900, h: 200 }, display).lines).toEqual([
      'a b',
    ]);
  });

  it('wrapLines / ellipsize helpers', () => {
    const m = fakeMeasurer();
    m.font = cssFont('sans', 10, '400');
    expect(wrapLines(m, 'aa bb cc', 20, 0)).toEqual(['aa', 'bb', 'cc']);
    expect(wrapLines(m, '', 30, 0)).toEqual(['']);
    const e = ellipsize(m, 'abcdefghij', 30, 0);
    expect(e.endsWith('…')).toBe(true);
    expect(fakeWidth(e, m.font)).toBeLessThanOrEqual(30);
    expect(ellipsize(m, 'ab', 30, 0)).toBe('ab');
  });
});

describe('tabular numbers', () => {
  it('uses one cell width for every digit', () => {
    const m = fakeMeasurer();
    m.font = cssFont('display', 100, '800');
    const cell = digitCellWidth(m);
    expect(cell).toBeCloseTo(60);
    expect(tabularWidth(m, '1,111')).toBeCloseTo(tabularWidth(m, '8,888'));
    expect(tabularWidth(m, '1,111')).toBeCloseTo(4 * 60 + 55);
  });
});
