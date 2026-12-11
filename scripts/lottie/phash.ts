/**
 * 64-bit perceptual hash (DCT pHash) for the "badges are visually distinct" check.
 *
 * Input: a square grayscale image (row-major luminance, any scale). It is area-
 * resampled to 32 × 32, transformed with a 2D DCT-II, and the 8 × 8 lowest
 * frequencies (minus DC) are thresholded at their median. Similar images have a
 * small Hamming distance; unrelated ones land around 32.
 */
const N = 32;
const K = 8;

function resample(gray: ArrayLike<number>, size: number): Float64Array {
  if (gray.length !== size * size) throw new RangeError('gray must be size × size');
  const out = new Float64Array(N * N);
  const cell = size / N;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let sum = 0;
      let n = 0;
      const y0 = Math.floor(y * cell);
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) * cell));
      const x0 = Math.floor(x * cell);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * cell));
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          sum += gray[yy * size + xx]!;
          n++;
        }
      }
      out[y * N + x] = sum / n;
    }
  }
  return out;
}

const COS: Float64Array = (() => {
  const t = new Float64Array(K * N);
  for (let u = 0; u < K; u++)
    for (let x = 0; x < N; x++) t[u * N + x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N));
  return t;
})();

/** pHash as a 64-char string of `0`/`1`. */
export function phash(gray: ArrayLike<number>, size: number): string {
  const img = resample(gray, size);
  const coef: number[] = [];
  for (let v = 0; v < K; v++) {
    for (let u = 0; u < K; u++) {
      let s = 0;
      for (let y = 0; y < N; y++) {
        const cy = COS[v * N + y]!;
        for (let x = 0; x < N; x++) s += img[y * N + x]! * COS[u * N + x]! * cy;
      }
      coef.push(s);
    }
  }
  const ac = coef.slice(1);
  const sorted = [...ac].sort((a, b) => a - b);
  const median = (sorted[31]! + sorted[32]!) / 2;
  return coef.map((c, i) => (i === 0 ? '0' : c > median ? '1' : '0')).join('');
}

export function hamming(a: string, b: string): number {
  if (a.length !== b.length) throw new RangeError('hash lengths differ');
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

/** RGBA (premultiplied or straight) composited over black → luminance 0–255. */
export function lumaOverBlack(rgba: ArrayLike<number>): Float64Array {
  const out = new Float64Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) {
    const a = rgba[i * 4 + 3]! / 255;
    // dotLottie canvases are straight alpha after getImageData.
    out[i] = (0.2126 * rgba[i * 4]! + 0.7152 * rgba[i * 4 + 1]! + 0.0722 * rgba[i * 4 + 2]!) * a;
  }
  return out;
}
