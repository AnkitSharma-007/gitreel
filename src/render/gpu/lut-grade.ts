/**
 * The per-tone colour grade (plan §2.5: "3D-LUT colour grade per tone, Clean = cool,
 * Roast = warm"), as pure math. `pnpm luts:gen` (`scripts/gen-luts.ts`) bakes it into
 * `public/textures/lut-{tone}.png`, which the post pass samples as a 32³ 3D texture.
 * The same math is the runtime fallback if the PNG can't be fetched.
 *
 * Display-space in, display-space out (the GPU layer has no linear stage). The grade
 * is subtle on purpose: brand colours must stay recognisable and ink stays ink.
 *
 * PNG layout ("strip"): `LUT_SIZE²` wide × `LUT_SIZE` tall, RGB. Blue selects the tile
 * (x / LUT_SIZE), red is x within the tile, green is y (row 0 = green 0).
 */
import type { Tone } from '@/core/types';

export const LUT_SIZE = 32;

export interface GradeParams {
  /** S-curve strength around mid grey (0 = none). */
  contrast: number;
  /** Saturation multiplier around luma. */
  saturation: number;
  /** Additive tint weighted toward the shadows. */
  shadows: readonly [number, number, number];
  /** Additive tint weighted toward the highlights. */
  highlights: readonly [number, number, number];
  /** Shadow lift (keeps near-black ink from crushing under H.264). */
  lift: number;
}

export const GRADES: Readonly<Record<Tone, GradeParams>> = Object.freeze({
  // Cool: violet-blue shadows, a faint cyan sheen on highlights.
  clean: {
    contrast: 0.12,
    saturation: 1.06,
    shadows: [0.006, 0.002, 0.03],
    highlights: [-0.012, 0.012, 0.02],
    lift: 0.004,
  },
  // Warm: plum shadows, amber highlights, a touch more bite.
  roast: {
    contrast: 0.16,
    saturation: 1.08,
    shadows: [0.026, 0.0, 0.014],
    highlights: [0.026, 0.008, -0.022],
    lift: 0.004,
  },
});

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/** Grade one display-space colour (each channel 0–1). */
export function grade(r: number, g: number, b: number, p: GradeParams): [number, number, number] {
  // Contrast: blend toward a smoothstep S-curve.
  const s = (c: number) => c + (c * c * (3 - 2 * c) - c) * p.contrast;
  let cr = s(r);
  let cg = s(g);
  let cb = s(b);
  // Saturation around Rec. 709 luma.
  const l = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  cr = l + (cr - l) * p.saturation;
  cg = l + (cg - l) * p.saturation;
  cb = l + (cb - l) * p.saturation;
  // Split toning: weights peak in the shadows / highlights and vanish at 0 and 1,
  // so pure black stays (almost) black and pure white stays white.
  const ws = 4 * l * (1 - l) * (1 - l) * 1.7;
  const wh = 4 * l * l * (1 - l) * 1.7;
  cr += p.shadows[0] * ws + p.highlights[0] * wh;
  cg += p.shadows[1] * ws + p.highlights[1] * wh;
  cb += p.shadows[2] * ws + p.highlights[2] * wh;
  const lift = (c: number) => p.lift + c * (1 - p.lift);
  return [clamp01(lift(cr)), clamp01(lift(cg)), clamp01(lift(cb))];
}

/** The 8-bit strip image of a tone's LUT: `LUT_SIZE² × LUT_SIZE` RGB, row-major. */
export function lutStrip(tone: Tone, size = LUT_SIZE): Uint8Array {
  const p = GRADES[tone];
  const w = size * size;
  const out = new Uint8Array(w * size * 3);
  const q = (v: number) => Math.round(v * 255);
  for (let gi = 0; gi < size; gi++) {
    for (let bi = 0; bi < size; bi++) {
      for (let ri = 0; ri < size; ri++) {
        const [r, g, b] = grade(ri / (size - 1), gi / (size - 1), bi / (size - 1), p);
        const o = (gi * w + bi * size + ri) * 3;
        out[o] = q(r);
        out[o + 1] = q(g);
        out[o + 2] = q(b);
      }
    }
  }
  return out;
}

/**
 * Strip pixels (RGB or RGBA, `channels`) → 3D texture data (RGBA, x = red fastest,
 * then green, then blue), as `Data3DTexture` expects.
 */
export function stripTo3d(strip: ArrayLike<number>, channels: 3 | 4, size = LUT_SIZE): Uint8Array {
  const w = size * size;
  const out = new Uint8Array(size * size * size * 4);
  for (let bi = 0; bi < size; bi++) {
    for (let gi = 0; gi < size; gi++) {
      for (let ri = 0; ri < size; ri++) {
        const s = (gi * w + bi * size + ri) * channels;
        const d = ((bi * size + gi) * size + ri) * 4;
        out[d] = strip[s]!;
        out[d + 1] = strip[s + 1]!;
        out[d + 2] = strip[s + 2]!;
        out[d + 3] = 255;
      }
    }
  }
  return out;
}

/** The 3D LUT data of a tone computed directly (the fallback when the PNG is missing). */
export function lut3d(tone: Tone, size = LUT_SIZE): Uint8Array {
  return stripTo3d(lutStrip(tone, size), 3, size);
}

/** Same-origin URL of a tone's LUT PNG. */
export function lutUrl(tone: Tone): string {
  return `/textures/lut-${tone}.png`;
}
