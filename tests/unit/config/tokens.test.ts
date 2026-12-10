import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { COLORS, THEME_COLOR } from '@/config/tokens';

const css = readFileSync(new URL('../../../app/globals.css', import.meta.url), 'utf8');
// Formatting-insensitive: whitespace, hex case and `.64` vs `0.64`.
const norm = (v: string) =>
  v
    .replace(/\s+/g, '')
    .toLowerCase()
    .replace(/(^|[^\d])\.(\d)/g, '$10.$2');

describe('design tokens', () => {
  it('globals.css @theme mirrors src/config/tokens.ts', () => {
    const themed = new Map<string, string>();
    for (const m of css.matchAll(/--color-([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      themed.set(m[1]!, m[2]!);
    }
    for (const [name, value] of Object.entries(COLORS)) {
      expect(themed.has(name), `--color-${name} missing from app/globals.css`).toBe(true);
      expect(norm(themed.get(name)!), `--color-${name}`).toBe(norm(value));
    }
    expect([...themed.keys()].sort()).toEqual(Object.keys(COLORS).sort());
  });

  it('uses ink-950 as the theme color', () => {
    expect(THEME_COLOR).toBe('#07070C');
  });
});
