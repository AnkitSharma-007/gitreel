/**
 * P09 acceptance (automated, no browser): every shipped Lottie file is ≤ 80 KB,
 * vector-only, expression-free and text-free; the catalog is complete; the
 * committed outputs match a fresh deterministic build; the CC0 dedication ships.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { auditLottie, MAX_BYTES } from '../../../scripts/lottie/audit';
import { generate, OUT_DIR } from '../../../scripts/lottie/build';
import { buildAll, catalog } from '../../../scripts/lottie/catalog';
import { ARCHETYPE_IDS } from '../../../src/core/types';

const files = readdirSync(OUT_DIR).filter((f) => f.endsWith('.json') && f !== 'manifest.json');

describe('public/lottie', () => {
  it('ships every catalog asset and nothing else', () => {
    expect(files.sort()).toEqual(
      catalog()
        .map((e) => e.file)
        .sort(),
    );
    expect(files).toHaveLength(30);
  });

  it.each(files)('%s passes the audit (≤ 80 KB, no raster/expressions/text)', (f) => {
    const text = readFileSync(join(OUT_DIR, f), 'utf8');
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_BYTES);
    expect(auditLottie(text)).toEqual([]);
  });

  it('has a clean and a roast badge for all 10 archetypes (1024², 1.8–2.5 s at 30 fps)', () => {
    for (const id of ARCHETYPE_IDS) {
      for (const tone of ['clean', 'roast']) {
        const json = JSON.parse(readFileSync(join(OUT_DIR, `${id}-${tone}.json`), 'utf8')) as {
          w: number;
          h: number;
          fr: number;
          op: number;
          ip: number;
        };
        expect([json.w, json.h, json.fr]).toEqual([1024, 1024, 30]);
        const seconds = (json.op - json.ip) / json.fr;
        expect(seconds).toBeGreaterThanOrEqual(1.8);
        expect(seconds).toBeLessThanOrEqual(2.5);
      }
    }
  });

  it('has the icons and the finale sticker set', () => {
    for (const f of ['icon-flame', 'icon-star', 'icon-sparkle', 'icon-check'])
      expect(files).toContain(`${f}.json`);
    for (const s of ['seal', 'flame-burst', 'shipped']) {
      expect(files).toContain(`sticker-${s}-clean.json`);
      expect(files).toContain(`sticker-${s}-roast.json`);
    }
  });

  it('manifest describes every file with correct sizes', () => {
    const m = JSON.parse(readFileSync(join(OUT_DIR, 'manifest.json'), 'utf8')) as {
      fps: number;
      license: string;
      assets: {
        id: string;
        url: string;
        bytes: number;
        frames: number;
        settle: number;
        loop: [number, number] | null;
      }[];
    };
    expect(m.fps).toBe(30);
    expect(m.license).toBe('CC0-1.0');
    expect(m.assets.map((a) => a.url.replace('/lottie/', '')).sort()).toEqual([...files].sort());
    for (const a of m.assets) {
      expect(a.bytes).toBe(Buffer.byteLength(readFileSync(join(OUT_DIR, `${a.id}.json`))));
      expect(a.settle).toBeLessThan(a.frames);
      if (a.loop) expect(a.loop[1]).toBeLessThanOrEqual(a.frames);
    }
  });

  it('LICENSE.txt contains the CC0-1.0 dedication', () => {
    const text = readFileSync(join(OUT_DIR, 'LICENSE.txt'), 'utf8');
    expect(text).toContain('CC0 1.0 Universal');
    expect(text).toContain('waived all copyright');
    expect(text).toContain('https://creativecommons.org/publicdomain/zero/1.0/');
  });
});

describe('generator', () => {
  it('is deterministic and the committed files are up to date (run pnpm lottie:build)', () => {
    const a = generate().outputs;
    const b = generate().outputs;
    expect(a.map((o) => o.content)).toEqual(b.map((o) => o.content));
    for (const o of a) {
      expect(existsSync(o.path), o.path).toBe(true);
      expect(readFileSync(o.path, 'utf8') === o.content, `${o.path} is stale`).toBe(true);
    }
  });

  it('builds the frame counts the catalog declares', () => {
    for (const b of buildAll()) expect(b.json.op).toBe(b.entry.frames);
  });
});

describe('auditLottie', () => {
  const base = () =>
    JSON.parse(readFileSync(join(OUT_DIR, 'icon-check.json'), 'utf8')) as Record<string, unknown>;
  const issues = (j: unknown) => auditLottie(JSON.stringify(j));

  it('flags raster assets, expressions, text layers and fonts', () => {
    const raster = base();
    (raster.assets as unknown[]).push({
      id: 'img',
      w: 10,
      h: 10,
      u: '',
      p: 'data:image/png;base64,AAAA',
      e: 1,
    });
    expect(issues(raster).join()).toMatch(/raster/);

    const expr = base();
    (expr.layers as { ks: { o: Record<string, unknown> } }[])[0]!.ks.o.x = 'wiggle(1,1)';
    expect(issues(expr).join()).toMatch(/expression/);

    const text = base();
    (text.layers as unknown[]).push({ ty: 5, nm: 'title', ks: {}, t: {} });
    text.fonts = { list: [] };
    expect(issues(text).join()).toMatch(/\(text\)/);
    expect(issues(text).join()).toMatch(/fonts/);
  });

  it('flags oversize files, bad refIds and null numbers', () => {
    const big = base();
    big.nm = 'x'.repeat(MAX_BYTES);
    expect(issues(big).join()).toMatch(/max/);

    const ref = base();
    (ref.layers as unknown[]).push({ ty: 0, nm: 'pc', refId: 'missing', ks: {} });
    expect(issues(ref).join()).toMatch(/unknown refId/);

    const nul = base();
    nul.w = null;
    expect(issues(nul).join()).toMatch(/null value/);
  });

  it('accepts numeric easing handles named x', () => {
    expect(issues(base())).toEqual([]);
  });
});
