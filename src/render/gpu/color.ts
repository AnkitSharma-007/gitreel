/**
 * Palette strings → shader-ready RGB triples (display sRGB, 0–1). The GPU layer works in
 * display space end to end (`LinearSRGBColorSpace` output + custom shaders, P03), so
 * no gamma conversion happens here. Pure: no `three`.
 */

export type Rgb = readonly [number, number, number];

const HEX6 = /^#([0-9a-f]{6})$/i;
const HEX3 = /^#([0-9a-f]{3})$/i;
const RGBA = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i;

/** `#RRGGBB`, `#RGB` or `rgb(a)(…)` → `[r, g, b]` in 0–1 (alpha ignored). */
export function rgb(color: string): Rgb {
  let m = HEX6.exec(color);
  if (m) {
    const n = parseInt(m[1]!, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  m = HEX3.exec(color);
  if (m) {
    const [r, g, b] = m[1]!.split('').map((c) => parseInt(c + c, 16) / 255);
    return [r!, g!, b!];
  }
  m = RGBA.exec(color);
  if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
  throw new RangeError(`unsupported color: ${color}`);
}

/** Alpha of an `rgba(…)` string (1 for hex). */
export function alphaOf(color: string): number {
  const m = RGBA.exec(color);
  return m?.[4] != null ? Number(m[4]) : 1;
}

/** Rec. 709 luma of a display-space triple. */
export function luma([r, g, b]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Scale a triple (emissive boost above 1 feeds the bloom threshold). */
export function scaleRgb([r, g, b]: Rgb, k: number): Rgb {
  return [r * k, g * k, b * k];
}

/**
 * A 32-bit seed → a float in [0, 1) that is exact in float32 (24 bits), for `uSeed`
 * uniforms. Shaders derive their lattice offsets from it.
 */
export function seedUniform(seed: number): number {
  return ((seed >>> 8) & 0xffffff) / 0x1000000;
}
