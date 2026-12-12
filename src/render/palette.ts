/**
 * Canvas palette (plan §5.2), built from the brand tokens in `src/config/tokens.ts`
 * (the same values Tailwind and OG use). Pure and worker-safe.
 */
import { COLORS, TONE_ACCENTS } from '@/config/tokens';
import { contrastRatio } from '@/core/compute/languages';
import type { ArchetypeId, Tone } from '@/core/types';
import type { SceneId } from './timeline';
import type { Palette } from './types';

const HEX = /^#([0-9a-f]{6})$/i;

function rgbOf(hex: string): [number, number, number] {
  const m = HEX.exec(hex);
  if (!m) throw new RangeError(`not a #RRGGBB color: ${hex}`);
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexOf(r: number, g: number, b: number): string {
  const c = (v: number) =>
    Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

/** Linear sRGB-space mix of two `#RRGGBB` colors (t = 0 → a, 1 → b). */
export function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = rgbOf(a);
  const [br, bg, bb] = rgbOf(b);
  return hexOf(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

/** `#RRGGBB` + alpha → `rgba(r,g,b,a)`. */
export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = rgbOf(hex);
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 1000;
  return `rgba(${r},${g},${b},${a})`;
}

/** Composite `fg` at `alpha` over an opaque `bg` → `#RRGGBB` (for contrast checks). */
export function over(fg: string, alpha: number, bg: string): string {
  return mixHex(bg, fg, alpha);
}

/** The text color (paper or ink) with the better contrast on `bg`. */
export function textOn(bg: string): string {
  return contrastRatio(bg, COLORS.paper) >= contrastRatio(bg, COLORS['ink-950'])
    ? COLORS.paper
    : COLORS['ink-950'];
}

// ── Language colours on ink ───────────────────────────────────────────

/** Linguist colours below this contrast on ink-950 are lifted (C's #555555 is ~2.7). */
export const LANGUAGE_MIN_CONTRAST = 5.5;
/** Two language colours closer than this (sRGB distance, 0–441) are pushed apart. */
export const LANGUAGE_MIN_DISTANCE = 80;

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h =
    max === R
      ? ((G - B) / d + (G < B ? 6 : 0)) * 60
      : max === G
        ? ((B - R) / d + 2) * 60
        : ((R - G) / d + 4) * 60;
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const C = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const X = C * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] =
    hp < 1
      ? [C, X, 0]
      : hp < 2
        ? [X, C, 0]
        : hp < 3
          ? [0, C, X]
          : hp < 4
            ? [0, X, C]
            : hp < 5
              ? [X, 0, C]
              : [C, 0, X];
  const m = l - C / 2;
  return hexOf((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

function rgbDistance(a: string, b: string): number {
  const [ar, ag, ab] = rgbOf(a);
  const [br, bg, bb] = rgbOf(b);
  return Math.hypot(ar - br, ag - bg, ab - bb);
}

/** Mix toward white until the colour reads on ink-950 (keeps its hue). */
function liftOnInk(hex: string): string {
  let c = hex;
  for (let i = 0; i < 12 && contrastRatio(c, COLORS['ink-950']) < LANGUAGE_MIN_CONTRAST; i++) {
    c = mixHex(c, '#FFFFFF', 0.1);
  }
  return c;
}

/**
 * The colours the language scene and the finale draw, in `languages.top` order: each
 * linguist colour lifted to read on ink (so a dark one, such as C's grey, is not the
 * dimmest ring on screen), and any colour too close to an earlier one nudged in hue or
 * lightness so two languages never share a swatch (TypeScript and Lean are both blue).
 */
export function languageDisplayColors(colors: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of colors) {
    const base = liftOnInk(HEX.test(raw) ? raw : '#8B8B9A');
    const [h, s, l] = rgbToHsl(...rgbOf(base));
    const variants = [
      base,
      ...[40, -40, 80, -80, 140].map((dh) => hslToHex(h + dh, Math.max(s, 0.45), l)),
      hslToHex(h, s, Math.min(0.85, l + 0.18)),
    ].map(liftOnInk);
    const pick =
      variants.find((v) => out.every((o) => rgbDistance(o, v) >= LANGUAGE_MIN_DISTANCE)) ?? base;
    out.push(pick);
  }
  return out;
}

/** Calendar heat scale (levels 0–4): ink → volt, deliberately not GitHub green (§5.2). */
export const HEAT_SCALE: Palette['heat'] = Object.freeze([
  COLORS['ink-700'],
  mixHex(COLORS['ink-900'], COLORS.volt, 0.3),
  mixHex(COLORS['ink-900'], COLORS.volt, 0.55),
  mixHex(COLORS['ink-900'], COLORS.volt, 0.78),
  COLORS.volt,
] as const);

/** Per-archetype duotones (scene 6). */
export const ARCHETYPE_DUOTONES: Readonly<Record<ArchetypeId, readonly [string, string]>> =
  Object.freeze({
    'streak-machine': [COLORS.cyan, COLORS.volt],
    'weekend-warrior': [COLORS.ember, COLORS.magenta],
    reviewer: [COLORS.ultraviolet, COLORS.cyan],
    polyglot: [COLORS.magenta, COLORS.cyan],
    'merge-machine': [COLORS.ultraviolet, COLORS.volt],
    sprinter: [COLORS.volt, COLORS.ember],
    marathoner: [COLORS.cyan, COLORS.ultraviolet],
    'commit-cannon': [COLORS.ember, COLORS.volt],
    'steady-shipper': [COLORS.ultraviolet, COLORS.magenta],
    'quiet-builder': [COLORS['ink-700'], COLORS.cyan],
  });

/** Build the palette for a tone and the user's archetype. */
export function createPalette(tone: Tone, archetypeId: ArchetypeId): Palette {
  const { primary, secondary } = TONE_ACCENTS[tone];
  const duo = ARCHETYPE_DUOTONES[archetypeId];
  const scenes: Record<SceneId, readonly [string, string]> = {
    opener: [primary, secondary],
    heatwave: [COLORS['ink-950'], COLORS.volt],
    streak: [tone === 'clean' ? COLORS.cyan : COLORS.ember, COLORS.volt],
    stack: [COLORS['ink-900'], COLORS['ink-950']],
    impact:
      tone === 'clean' ? [COLORS.ultraviolet, COLORS.magenta] : [COLORS.magenta, COLORS.ember],
    archetype: duo,
    finale: [primary, secondary],
    quiet: [COLORS['ink-900'], primary],
  };
  return Object.freeze({
    tone,
    ink950: COLORS['ink-950'],
    ink900: COLORS['ink-900'],
    ink700: COLORS['ink-700'],
    paper: COLORS.paper,
    paper64: COLORS['paper-64'],
    volt: COLORS.volt,
    primary,
    secondary,
    heat: HEAT_SCALE,
    scenes: Object.freeze(scenes),
    archetype: duo,
    archetypeId,
  });
}
