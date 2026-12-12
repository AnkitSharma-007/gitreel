/**
 * Render assets (plan §1.6): brand fonts for the window and for workers, the avatar
 * bitmap and the seeded noise tile. Resolved once before frame 0.
 *
 * Worker-safe: only `fetch`, `FontFace`, `createImageBitmap` and canvas APIs, all of
 * which exist in workers. Nothing here reads the clock or `Math.random`.
 */
import { hash2 } from './prng';
import type { NoiseTexture, RenderAssets, RenderCanvas } from './types';

// ── Fonts ─────────────────────────────────────────────────────────────

/**
 * Canvas font families. They are registered under our own names (not the hashed names
 * `next/font` gives the CSS faces), so the same strings work in the window and in a
 * worker.
 */
export const FONT_FAMILIES = Object.freeze({
  /** Bricolage Grotesque 700/800: hero numerals, display. */
  display: 'GitReel Display',
  /** Geist 400/500/600: subheads, body. */
  sans: 'GitReel Sans',
  /** Geist Mono 500: labels, captions, tabular runs. */
  mono: 'GitReel Mono',
});

export type FontRole = keyof typeof FONT_FAMILIES;

export interface FontFaceSpec {
  role: FontRole;
  family: string;
  weight: '400' | '500' | '600' | '700' | '800';
  /** File in `public/fonts/`. */
  file: string;
}

/** The static faces the canvas uses (§5.3). Same files as `app/layout.tsx`. */
export const FONT_FACES: readonly FontFaceSpec[] = Object.freeze([
  {
    role: 'display',
    family: FONT_FAMILIES.display,
    weight: '700',
    file: 'BricolageGrotesque-Bold.woff2',
  },
  {
    role: 'display',
    family: FONT_FAMILIES.display,
    weight: '800',
    file: 'BricolageGrotesque-ExtraBold.woff2',
  },
  { role: 'sans', family: FONT_FAMILIES.sans, weight: '400', file: 'Geist-Regular.woff2' },
  { role: 'sans', family: FONT_FAMILIES.sans, weight: '500', file: 'Geist-Medium.woff2' },
  { role: 'sans', family: FONT_FAMILIES.sans, weight: '600', file: 'Geist-SemiBold.woff2' },
  { role: 'mono', family: FONT_FAMILIES.mono, weight: '500', file: 'GeistMono-Medium.woff2' },
]);

const FALLBACK_STACK: Readonly<Record<FontRole, string>> = {
  display: 'ui-sans-serif, system-ui, sans-serif',
  sans: 'ui-sans-serif, system-ui, sans-serif',
  mono: 'ui-monospace, Menlo, monospace',
};

/** A CSS font shorthand for `ctx.font`, with the system fallback stack. */
export function cssFont(role: FontRole, sizePx: number, weight: FontFaceSpec['weight']): string {
  const size = Math.round(sizePx * 100) / 100;
  return `${weight} ${size}px "${FONT_FAMILIES[role]}", ${FALLBACK_STACK[role]}`;
}

export function fontUrl(face: FontFaceSpec, origin = ''): string {
  return pageFontUrl(face) ?? `${origin}/fonts/${face.file}`;
}

/** The CSS variable `app/layout.tsx` (next/font) sets for each role's family. */
const PAGE_FONT_VARS: Readonly<Record<FontRole, string>> = {
  display: '--font-bricolage',
  sans: '--font-geist-sans',
  mono: '--font-geist-mono',
};

let pageFontUrls: Map<string, string> | null | undefined;

/**
 * On the main thread: the URL the page's own CSS (next/font) serves a face from, a
 * hashed `/_next/static/media` copy of the same file that the page already preloads
 * with an immutable cache. Loading that instead of `/fonts/*` means each face is
 * downloaded once per visit, not twice (P17). Null in a worker, or when the page has
 * no matching `@font-face` rule; `/fonts/*` is the fallback.
 */
function pageFontUrl(face: FontFaceSpec): string | null {
  if (pageFontUrls === undefined) pageFontUrls = readPageFontUrls();
  return pageFontUrls?.get(`${face.role}:${face.weight}`) ?? null;
}

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, '');

function readPageFontUrls(): Map<string, string> | null {
  const doc = (globalThis as FontScope).document;
  if (!doc?.styleSheets || typeof getComputedStyle !== 'function') return null;
  const root = getComputedStyle(doc.documentElement);
  const roleOf = new Map<string, FontRole>();
  for (const role of Object.keys(PAGE_FONT_VARS) as FontRole[]) {
    const family = unquote(root.getPropertyValue(PAGE_FONT_VARS[role]).split(',')[0] ?? '');
    if (family) roleOf.set(family, role);
  }
  if (roleOf.size === 0) return null;
  const urls = new Map<string, string>();
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (typeof CSSFontFaceRule === 'undefined' || !(rule instanceof CSSFontFaceRule)) continue;
      const role = roleOf.get(unquote(rule.style.getPropertyValue('font-family')));
      const src = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(rule.style.getPropertyValue('src'));
      if (!role || !src?.[1]) continue;
      const weight = rule.style.getPropertyValue('font-weight').trim();
      urls.set(`${role}:${weight}`, new URL(src[1], sheet.href ?? doc.baseURI).href);
    }
  }
  return urls.size ? urls : null;
}

/** A face's bytes, fetched on the main thread and transferred to a worker. */
export interface FontBuffer {
  family: string;
  weight: string;
  data: ArrayBuffer;
}

type FontScope = typeof globalThis & { fonts?: FontFaceSet; document?: Document };

/** `document.fonts` on the main thread, `self.fonts` in a worker, else null. */
export function currentFontSet(): FontFaceSet | null {
  const g = globalThis as FontScope;
  if (typeof g.document !== 'undefined' && g.document?.fonts) return g.document.fonts;
  return g.fonts ?? null;
}

async function addFaces(
  set: FontFaceSet,
  faces: readonly { family: string; weight: string; source: string | ArrayBuffer }[],
): Promise<boolean> {
  const results = await Promise.allSettled(
    faces.map(async ({ family, weight, source }) => {
      const face = new FontFace(
        family,
        typeof source === 'string' ? `url(${source}) format("woff2")` : source,
        { weight, style: 'normal', display: 'block' },
      );
      await face.load();
      set.add(face);
    }),
  );
  return results.every((r) => r.status === 'fulfilled');
}

let windowFonts: Promise<boolean> | null = null;

/**
 * Load the brand faces into this scope's font set by URL (main thread, or a worker
 * that can fetch). Memoized per scope. Resolves `true` when every face loaded.
 */
export function loadFonts(origin = ''): Promise<boolean> {
  if (windowFonts) return windowFonts;
  const set = currentFontSet();
  if (!set) return Promise.resolve(false);
  windowFonts = addFaces(
    set,
    FONT_FACES.map((f) => ({ family: f.family, weight: f.weight, source: fontUrl(f, origin) })),
  ).catch(() => false);
  return windowFonts;
}

/** Fetch every face as bytes (main thread), to hand to a worker (transferable). */
export async function fetchFontBuffers(
  origin = '',
  fetchFn: typeof fetch = fetch,
): Promise<FontBuffer[]> {
  return Promise.all(
    FONT_FACES.map(async (f) => {
      const res = await fetchFn(fontUrl(f, origin));
      if (!res.ok) throw new Error(`font ${f.file}: HTTP ${res.status}`);
      return { family: f.family, weight: f.weight, data: await res.arrayBuffer() };
    }),
  );
}

/** Register fetched faces in a worker's `self.fonts` (or any font set). */
export function loadFontBuffers(
  buffers: readonly FontBuffer[],
  set: FontFaceSet | null = currentFontSet(),
): Promise<boolean> {
  if (!set) return Promise.resolve(false);
  return addFaces(
    set,
    buffers.map((b) => ({ family: b.family, weight: b.weight, source: b.data })),
  ).catch(() => false);
}

// ── Avatar ────────────────────────────────────────────────────────────

export interface AvatarOptions {
  /** Requested edge in px (the route clamps to 64–512). Default 256. */
  size?: number;
  origin?: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}

/**
 * The user's avatar via `/api/avatar/{login}` as an `ImageBitmap` (transferable to a
 * worker). Resolves `null` on any failure: scenes draw a monogram instead.
 */
export async function loadAvatar(
  login: string,
  opts: AvatarOptions = {},
): Promise<ImageBitmap | null> {
  const { size = 256, origin = '', fetchFn = fetch, signal } = opts;
  try {
    const res = await fetchFn(`${origin}/api/avatar/${encodeURIComponent(login)}?s=${size}`, {
      signal,
    });
    if (!res.ok) return null;
    return await createImageBitmap(await res.blob());
  } catch {
    return null;
  }
}

// ── Noise ─────────────────────────────────────────────────────────────

/**
 * A seeded monochrome noise tile: gray values around 128 (neutral under `overlay`),
 * alpha 255. Same seed → same bytes.
 */
export function createNoiseTexture(seed: number, size = 128): NoiseTexture {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = Math.floor(hash2(x, y, seed) * 256);
      const i = (y * size + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return Object.freeze({ size, seed, data });
}

/** A canvas: `OffscreenCanvas` when available, else a detached `<canvas>`. */
export function createScratchCanvas(w: number, h: number): RenderCanvas {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  const g = globalThis as FontScope;
  if (typeof g.document === 'undefined') throw new Error('no canvas implementation in this scope');
  const c = g.document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Assets for a render input. Fonts and avatar must already be loaded in this scope. */
export function createAssets(
  seed: number,
  parts: { fontsReady?: boolean; avatar?: ImageBitmap | null } = {},
): RenderAssets {
  return {
    fontsReady: parts.fontsReady ?? false,
    avatar: parts.avatar ?? null,
    noise: createNoiseTexture(seed),
  };
}
