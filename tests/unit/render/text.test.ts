import { describe, expect, it } from 'vitest';

import { fitText, isRtl, tokenize, type TextStyle } from '@/render/primitives/text';
import { fakeMeasurer, fakeWidth } from './fake-canvas';

const display: TextStyle = {
  role: 'display',
  weight: '800',
  maxSize: 100,
  minSize: 50,
  maxLines: 3,
};

describe('fitText', () => {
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
});
