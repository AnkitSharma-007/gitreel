/**
 * Pixel comparison for the golden-frame harness: SSIM on luma and a stable pixel hash.
 * Pure (no DOM), so it also runs in unit tests.
 */

export interface Pixels {
  width: number;
  height: number;
  /** RGBA, `width × height × 4`. */
  data: Uint8ClampedArray | Uint8Array;
}

function luma(p: Pixels): Float32Array {
  const n = p.width * p.height;
  const out = new Float32Array(n);
  const d = p.data;
  for (let i = 0; i < n; i++) {
    out[i] = 0.2126 * d[i * 4]! + 0.7152 * d[i * 4 + 1]! + 0.0722 * d[i * 4 + 2]!;
  }
  return out;
}

/**
 * Mean SSIM over `win × win` luma windows (stride `win / 2`). 1 = identical. Sizes must
 * match (otherwise 0).
 */
export function ssim(a: Pixels, b: Pixels, win = 8): number {
  if (a.width !== b.width || a.height !== b.height) return 0;
  const { width: w, height: h } = a;
  const la = luma(a);
  const lb = luma(b);
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  const step = Math.max(1, win >> 1);
  const n = win * win;
  let total = 0;
  let count = 0;
  for (let y = 0; y + win <= h; y += step) {
    for (let x = 0; x + win <= w; x += step) {
      let sa = 0;
      let sb = 0;
      let saa = 0;
      let sbb = 0;
      let sab = 0;
      for (let j = 0; j < win; j++) {
        const row = (y + j) * w + x;
        for (let i = 0; i < win; i++) {
          const va = la[row + i]!;
          const vb = lb[row + i]!;
          sa += va;
          sb += vb;
          saa += va * va;
          sbb += vb * vb;
          sab += va * vb;
        }
      }
      const ma = sa / n;
      const mb = sb / n;
      const va = saa / n - ma * ma;
      const vb = sbb / n - mb * mb;
      const cov = sab / n - ma * mb;
      total += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      count++;
    }
  }
  return count ? total / count : 1;
}

/** Count of pixels whose RGBA differs. */
export function diffCount(a: Pixels, b: Pixels): number {
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  let diff = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      a.data[i] !== b.data[i] ||
      a.data[i + 1] !== b.data[i + 1] ||
      a.data[i + 2] !== b.data[i + 2] ||
      a.data[i + 3] !== b.data[i + 3]
    ) {
      diff++;
    }
  }
  return diff;
}

/** FNV-1a over the bytes, hex. Stable across runs (not cryptographic). */
export function pixelHash(p: Pixels): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const d = p.data;
  for (let i = 0; i < d.length; i++) {
    h1 = Math.imul(h1 ^ d[i]!, 0x01000193) >>> 0;
    if ((i & 3) === 0) h2 = Math.imul(h2 ^ h1, 0x85ebca6b) >>> 0;
  }
  return `${p.width}x${p.height}-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
