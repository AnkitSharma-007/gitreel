/**
 * `pnpm luts:gen [--check]`: bake the per-tone colour grades (`src/render/gpu/lut-grade.ts`)
 * into `public/textures/lut-{clean,roast}.png` (32³ strip LUTs, RGB, no colour chunks so
 * browsers decode them untouched).
 *
 * `--check` decodes the committed PNGs and fails if their pixels differ from the grade
 * math (pixel compare, so a different zlib build can't cause a false failure).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

import { LUT_SIZE, lutStrip } from '../src/render/gpu/lut-grade';

const OUT_DIR = path.join(process.cwd(), 'public', 'textures');
const TONES = ['clean', 'roast'] as const;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const body = Buffer.concat([head.subarray(4), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head.subarray(0, 4), body, crc]);
}

/** Minimal PNG encoder: 8-bit RGB, filter 1 ("Sub") on every row (the red ramps compress well). */
export function encodePngRgb(w: number, h: number, rgb: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 1;
    for (let i = 0; i < w * 3; i++) {
      const cur = rgb[y * w * 3 + i]!;
      const left = i >= 3 ? rgb[y * w * 3 + i - 3]! : 0;
      raw[row + 1 + i] = (cur - left) & 0xff;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** Decode a PNG written by `encodePngRgb` (RGB, filters 0/1) back to pixels. */
export function decodePngRgb(png: Buffer): { w: number; h: number; rgb: Uint8Array } {
  let o = 8;
  let w = 0;
  let h = 0;
  const idat: Buffer[] = [];
  while (o < png.length) {
    const len = png.readUInt32BE(o);
    const type = png.toString('ascii', o + 4, o + 8);
    const data = png.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 2) throw new Error('not an 8-bit RGB PNG');
    } else if (type === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    const filter = raw[row];
    if (filter !== 0 && filter !== 1)
      throw new Error(`unsupported PNG filter ${filter} on row ${y}`);
    for (let i = 0; i < w * 3; i++) {
      const left = filter === 1 && i >= 3 ? rgb[y * w * 3 + i - 3]! : 0;
      rgb[y * w * 3 + i] = (raw[row + 1 + i]! + left) & 0xff;
    }
  }
  return { w, h, rgb };
}

function main(): void {
  const check = process.argv.includes('--check');
  const w = LUT_SIZE * LUT_SIZE;
  const h = LUT_SIZE;
  let failed = false;
  mkdirSync(OUT_DIR, { recursive: true });
  for (const tone of TONES) {
    const file = path.join(OUT_DIR, `lut-${tone}.png`);
    const strip = lutStrip(tone);
    if (check) {
      let ok = false;
      try {
        const got = decodePngRgb(readFileSync(file));
        ok =
          got.w === w &&
          got.h === h &&
          Buffer.compare(Buffer.from(got.rgb), Buffer.from(strip)) === 0;
      } catch {
        ok = false;
      }
      console.log(`${ok ? 'OK  ' : 'DIFF'} ${path.relative(process.cwd(), file)}`);
      failed ||= !ok;
      continue;
    }
    const png = encodePngRgb(w, h, strip);
    writeFileSync(file, png);
    console.log(`wrote ${path.relative(process.cwd(), file)} (${w}×${h}, ${png.length} B)`);
  }
  if (failed) {
    console.error('LUT PNGs are stale: run `pnpm luts:gen`.');
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) main();
