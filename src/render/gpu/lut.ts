/**
 * Runtime LUT loading: `public/textures/lut-{tone}.png` (strip layout, see
 * `lut-grade.ts`) → a 32³ `Data3DTexture`. Decoded without colour conversion. If the
 * PNG can't be fetched or decoded, the same grade is computed in JS instead, so a
 * missing file never changes the look. Memoized per tone.
 */
import {
  ClampToEdgeWrapping,
  Data3DTexture,
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  UnsignedByteType,
} from 'three';

import type { Tone } from '@/core/types';
import { createScratchCanvas } from '../assets';
import type { Ctx2D } from '../types';
import { LUT_SIZE, lut3d, lutUrl, stripTo3d } from './lut-grade';

export interface LutData {
  data: Uint8Array;
  /** Where it came from: the PNG, or the in-code fallback. */
  source: 'png' | 'computed';
}

const cache = new Map<Tone, Promise<LutData>>();

async function decodePng(blob: Blob): Promise<Uint8Array | null> {
  if (typeof createImageBitmap !== 'function') return null;
  const bmp = await createImageBitmap(blob, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  try {
    if (bmp.width !== LUT_SIZE * LUT_SIZE || bmp.height !== LUT_SIZE) return null;
    const c = createScratchCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d', { willReadFrequently: true }) as Ctx2D | null;
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
    c.width = 0;
    c.height = 0;
    return stripTo3d(img.data, 4);
  } finally {
    bmp.close();
  }
}

/** The 3D LUT bytes for a tone (fetches once per tone and scope). */
export function loadLutData(tone: Tone): Promise<LutData> {
  let p = cache.get(tone);
  if (!p) {
    p = (async (): Promise<LutData> => {
      try {
        if (typeof fetch !== 'function') throw new Error('no fetch');
        const res = await fetch(lutUrl(tone));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await decodePng(await res.blob());
        if (data) return { data, source: 'png' };
      } catch {
        // Fall through to the computed grade.
      }
      return { data: lut3d(tone), source: 'computed' };
    })();
    cache.set(tone, p);
  }
  return p;
}

export function createLutTexture(data: Uint8Array): Data3DTexture {
  const tex = new Data3DTexture(data, LUT_SIZE, LUT_SIZE, LUT_SIZE);
  tex.format = RGBAFormat;
  tex.type = UnsignedByteType;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.wrapR = ClampToEdgeWrapping;
  tex.colorSpace = NoColorSpace;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}
