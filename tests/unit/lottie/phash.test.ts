import { describe, expect, it } from 'vitest';

import { hamming, lumaOverBlack, phash } from '../../../scripts/lottie/phash';

const S = 128;
function img(f: (x: number, y: number) => number): Float64Array {
  const g = new Float64Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) g[y * S + x] = f(x / S - 0.5, y / S - 0.5);
  return g;
}
const disc = img((x, y) => (Math.hypot(x, y) < 0.35 ? 255 : 0));
const square = img((x, y) => (Math.max(Math.abs(x), Math.abs(y)) < 0.3 ? 255 : 0));
const diamond = img((x, y) => (Math.abs(x) + Math.abs(y) < 0.38 ? 255 : 0));
const bar = img((x) => (Math.abs(x) < 0.12 ? 255 : 0));

describe('phash', () => {
  it('is 64 bits and stable', () => {
    expect(phash(disc, S)).toHaveLength(64);
    expect(hamming(phash(disc, S), phash(disc, S))).toBe(0);
  });

  it('is robust to small perturbations', () => {
    const noisy = disc.map((v, i) => Math.min(255, v + ((i * 7919) % 13)));
    expect(hamming(phash(disc, S), phash(noisy, S))).toBeLessThan(6);
  });

  it('separates different silhouettes', () => {
    const hashes = [disc, square, diamond, bar].map((g) => phash(g, S));
    for (let i = 0; i < hashes.length; i++) {
      for (let j = i + 1; j < hashes.length; j++)
        expect(hamming(hashes[i]!, hashes[j]!)).toBeGreaterThanOrEqual(10);
    }
  });

  it('composites RGBA over black', () => {
    const l = lumaOverBlack([255, 255, 255, 255, 255, 255, 255, 0]);
    expect(l[0]).toBeCloseTo(255);
    expect(l[1]).toBe(0);
    expect(() => phash(new Float64Array(10), 4)).toThrow(RangeError);
    expect(() => hamming('01', '0')).toThrow(RangeError);
  });
});
