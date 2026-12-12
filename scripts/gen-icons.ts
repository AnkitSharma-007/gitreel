/**
 * Generates the app icons from the brand tokens (`src/config/tokens.ts`):
 * - `app/icon.svg`: the scalable icon (modern browsers);
 * - `app/favicon.ico`: 16/32/48 px PNGs in an ICO container (`/favicon.ico`, legacy
 *   browsers, crawlers);
 * - `app/apple-icon.png`: 180 px, full-bleed (iOS applies its own rounded mask).
 *
 * The mark is the brand square used on the OG cards (135° ultraviolet → cyan gradient)
 * with an ink play triangle.
 *
 * Usage: `pnpm icons:gen`. Requires `rsvg-convert` (librsvg, a local dev tool that isn't
 * distributed; `brew install librsvg` or `apt install librsvg2-bin`). Same tool version,
 * same bytes.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COLORS } from '../src/config/tokens';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const APP = join(ROOT, 'app');

/** The icon on a 64-unit grid. `rounded: false` gives a full-bleed square (Apple). */
export function iconSvg({ rounded }: { rounded: boolean }): string {
  const radius = rounded ? 16 : 0;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">',
    `<stop offset="0" stop-color="${COLORS.ultraviolet}"/>`,
    `<stop offset="1" stop-color="${COLORS.cyan}"/>`,
    '</linearGradient></defs>',
    `<rect width="64" height="64" rx="${radius}" fill="url(#g)"/>`,
    `<path d="M25 19 L46 32 L25 45 Z" fill="${COLORS['ink-950']}" stroke="${COLORS['ink-950']}" stroke-width="6" stroke-linejoin="round"/>`,
    '</svg>',
    '',
  ].join('');
}

function rasterize(svg: string, size: number): Buffer {
  return execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-f', 'png'], {
    input: svg,
  });
}

/** An ICO file holding PNG images (supported by every current browser). */
export function buildIco(images: readonly { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);

  const entries: Buffer[] = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 = 256)
    e.writeUInt8(size >= 256 ? 0 : size, 1); // height
    e.writeUInt8(0, 2); // palette colours
    e.writeUInt8(0, 3); // reserved
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

function main(): void {
  const rounded = iconSvg({ rounded: true });
  writeFileSync(join(APP, 'icon.svg'), rounded);

  const ico = buildIco([16, 32, 48].map((size) => ({ size, png: rasterize(rounded, size) })));
  writeFileSync(join(APP, 'favicon.ico'), ico);

  writeFileSync(join(APP, 'apple-icon.png'), rasterize(iconSvg({ rounded: false }), 180));

  console.log(
    `icons:gen wrote app/icon.svg, app/favicon.ico (${ico.length} B), app/apple-icon.png`,
  );
}

main();
