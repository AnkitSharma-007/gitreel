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
