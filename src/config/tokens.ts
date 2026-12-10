/**
 * Brand color tokens (plan §5.2). Shared by Tailwind (`app/globals.css` `@theme`),
 * the canvas palette (`src/render/palette.ts`) and OG images.
 *
 * `app/globals.css` must mirror these values; a unit test keeps them in sync.
 */
export const COLORS = {
  'ink-950': '#07070C',
  'ink-900': '#0E0E17',
  'ink-700': '#2A2A3A',
  paper: '#F5F5F7',
  'paper-64': 'rgba(245,245,247,.64)',
  volt: '#C6FF3D',
  ultraviolet: '#7A5CFF',
  cyan: '#2EE6D6',
  magenta: '#FF3DA5',
  ember: '#FF7A3D',
} as const;

export type ColorToken = keyof typeof COLORS;

/** Primary/secondary accents per tone (Clean vs Roast). */
export const TONE_ACCENTS = {
  clean: { primary: COLORS.ultraviolet, secondary: COLORS.cyan },
  roast: { primary: COLORS.magenta, secondary: COLORS.ember },
} as const;

/** `<meta name="theme-color">` and the base background. */
export const THEME_COLOR = COLORS['ink-950'];
