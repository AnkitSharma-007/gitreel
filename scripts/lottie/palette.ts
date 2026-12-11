/**
 * Asset palettes, derived from the brand tokens (`src/config/tokens.ts`) and the
 * archetype duotones (`src/render/palette.ts`), so the assets can never drift from
 * the canvas palette.
 *
 * Tone rule: **the frame carries the tone, the emblem carries the identity.** The
 * rim, sparks and plate tint swap between Clean (ultraviolet → cyan) and Roast
 * (magenta → ember); the emblem keeps its archetype duotone in both tones, so a
 * badge is recognizable either way.
 */
import { COLORS, TONE_ACCENTS } from '../../src/config/tokens';
import type { ArchetypeId, Tone } from '../../src/core/types';
import { ARCHETYPE_DUOTONES, mixHex } from '../../src/render/palette';

export const TONES = ['clean', 'roast'] as const satisfies readonly Tone[];

export interface AssetColors {
  tone: Tone;
  /** Emblem duotone (identity). */
  a: string;
  b: string;
  /** Tone accents (frame, sparks). */
  primary: string;
  secondary: string;
  /** Plate gradient (top → bottom). */
  plateTop: string;
  plateBottom: string;
  /** Hairline / highlights. */
  paper: string;
  ink: string;
  ink900: string;
  ink700: string;
  volt: string;
  ember: string;
  magenta: string;
  cyan: string;
  ultraviolet: string;
}

/** A readable emblem duotone: very dark duotone members are lifted toward paper. */
function lift(hex: string): string {
  return hex === COLORS['ink-700'] ? mixHex(COLORS['ink-700'], COLORS.paper, 0.35) : hex;
}

export function toneColors(tone: Tone, archetype?: ArchetypeId): AssetColors {
  const { primary, secondary } = TONE_ACCENTS[tone];
  const [a, b] = archetype ? ARCHETYPE_DUOTONES[archetype] : [primary, secondary];
  return {
    tone,
    a: lift(a),
    b: lift(b),
    primary,
    secondary,
    plateTop: mixHex(COLORS['ink-900'], primary, 0.2),
    plateBottom: COLORS['ink-950'],
    paper: COLORS.paper,
    ink: COLORS['ink-950'],
    ink900: COLORS['ink-900'],
    ink700: COLORS['ink-700'],
    volt: COLORS.volt,
    ember: COLORS.ember,
    magenta: COLORS.magenta,
    cyan: COLORS.cyan,
    ultraviolet: COLORS.ultraviolet,
  };
}
