/**
 * Copy system entry point (plan §3.4): every user-facing word of the story and the
 * video, derived deterministically from `(stats, tone)`.
 *
 * - `resolveCopy(stats, tone, opts)` → one `SceneCopy` per scene of the user's
 *   variant (7 scenes, or 4 on the low-activity path).
 * - Variant index per scene = `fnv1a(login + sceneId + tone) % n` (`hash.ts`).
 * - Low-activity users always get Clean copy, even when Roast is requested.
 * - Every slot is non-empty and within `SLOT_BUDGETS`.
 */
import type { Tone, WrappedStats } from '@/core/types';

import { CLEAN } from './clean';
import { buildContext, formatShortDate, textLength, truncate, type Variants } from './context';
import { variantIndex, variantSeed } from './hash';
import { ROAST } from './roast';
import {
  type CopyOptions,
  type CopySceneId,
  FULL_SCENE_ORDER,
  LOW_ACTIVITY_SCENE_ORDER,
  type SceneCopy,
  type SceneCopyOf,
  SLOT_BUDGETS,
  type SlotKey,
} from './types';
import { UI } from './ui';

export * from './types';
export {
  ARCHETYPES,
  archetypeName,
  whyThisBadge,
  withArticle,
  type ArchetypeCopy,
} from './archetypes';
export { buildCaption } from './caption';
export {
  aNumber,
  count,
  formatNumber,
  formatPercent,
  formatShortDate,
  hashtag,
  indefinite,
  monthName,
  siteHostFromUrl,
  textLength,
} from './context';
export { fnv1a, variantIndex, variantSeed } from './hash';
export { BANNED_TERMS, findBannedTerm } from './roast';
export { formatCountdown, PRIVATE_CONTRIBUTIONS, UI } from './ui';

/** The tone copy is actually written in: Clean for low-activity users. */
export function effectiveTone(stats: WrappedStats, tone: Tone): Tone {
  return stats.flags.lowActivity ? 'clean' : tone;
}

/** Scene ids of the user's story, in order (`FULL_SCENE_ORDER` or `LOW_ACTIVITY_SCENE_ORDER`). */
export function sceneOrder(stats: WrappedStats): readonly CopySceneId[] {
  return stats.flags.lowActivity ? LOW_ACTIVITY_SCENE_ORDER : FULL_SCENE_ORDER;
}

/**
 * Year label of a snapshot (plan §3.5): `"{year}"` once the year is complete and the
 * data reaches Dec 31, otherwise `"{year} so far · through {Mon D}"`. Reads only the
 * stats, so the story, the video and the OG image agree. Matches `yearLabel()` in
 * `src/config/year.ts` for `now = stats.generatedAt`.
 */
export function copyYearLabel(stats: WrappedStats, year: number, locale = 'en-US'): string {
  if (stats.isYearComplete && stats.periodEnd.slice(5) === '12-31') return UI.year.complete(year);
  const through =
    locale === 'en-US'
      ? formatShortDate(stats.periodEnd)
      : new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
          new Date(`${stats.periodEnd}T00:00:00Z`),
        );
  return UI.year.soFar(year, through);
}

/** One rendered variant of one slot (all variants, for tests and `pnpm copy:preview`). */
export interface CopyVariantRow {
  key: SlotKey;
  sceneId: CopySceneId;
  slot: string;
  /** Variant index within the slot. */
  index: number;
  /** Number of variants of the slot. */
  of: number;
  text: string;
  /** Whether `resolveCopy` picks this variant for the user. */
  chosen: boolean;
}

interface RenderedScene {
  sceneId: CopySceneId;
  tone: Tone;
  seed: number;
  slots: [slot: string, variants: readonly string[]][];
}

function renderScenes(stats: WrappedStats, tone: Tone, opts: CopyOptions): RenderedScene[] {
  const eff = effectiveTone(stats, tone);
  const templates = eff === 'roast' ? ROAST : CLEAN;
  const ctx = buildContext(stats, copyYearLabel(stats, opts.year, opts.locale), opts);
  return sceneOrder(stats).map((sceneId) => {
    const raw = templates[sceneId](ctx) as Readonly<Record<string, Variants>>;
    return {
      sceneId,
      tone: eff,
      seed: variantSeed(stats.profile.login, sceneId, eff),
      slots: Object.keys(SLOT_BUDGETS[sceneId]).map((slot) => {
        const v = raw[slot];
        return [slot, typeof v === 'string' ? [v] : (v ?? [])];
      }),
    };
  });
}

function fitSlot(key: string, text: string, budget: number, mode: CopyOptions['overflow']): string {
  if (text.trim() === '') throw new RangeError(`copy slot ${key} is empty`);
  if (textLength(text) <= budget) return text;
  if (mode === 'throw') {
    throw new RangeError(
      `copy slot ${key} is ${textLength(text)} chars (budget ${budget}): ${text}`,
    );
  }
  return truncate(text, budget);
}

/** Copy for every scene of the user's story, in scene order. */
export function resolveCopy(stats: WrappedStats, tone: Tone, opts: CopyOptions): SceneCopy[] {
  return renderScenes(stats, tone, opts).map(({ sceneId, tone: eff, seed, slots }) => {
    const budgets = SLOT_BUDGETS[sceneId] as Readonly<Record<string, number>>;
    const out: Record<string, string> = {};
    for (const [slot, variants] of slots) {
      const key = `${sceneId}.${slot}`;
      if (variants.length === 0) throw new RangeError(`copy slot ${key} has no variants`);
      const text = variants[variantIndex(seed, variants.length)]!;
      out[slot] = fitSlot(key, text, budgets[slot]!, opts.overflow);
    }
    return { sceneId, tone: eff, slots: out } as SceneCopy;
  });
}

/** Every variant of every slot (budget-checked like `resolveCopy`), marking the chosen ones. */
export function enumerateCopy(
  stats: WrappedStats,
  tone: Tone,
  opts: CopyOptions,
): CopyVariantRow[] {
  const rows: CopyVariantRow[] = [];
  for (const { sceneId, seed, slots } of renderScenes(stats, tone, opts)) {
    const budgets = SLOT_BUDGETS[sceneId] as Readonly<Record<string, number>>;
    for (const [slot, variants] of slots) {
      const key = `${sceneId}.${slot}` as SlotKey;
      const chosen = variantIndex(seed, Math.max(1, variants.length));
      variants.forEach((text, index) => {
        rows.push({
          key,
          sceneId,
          slot,
          index,
          of: variants.length,
          text: fitSlot(key, text, budgets[slot]!, opts.overflow),
          chosen: index === chosen,
        });
      });
    }
  }
  return rows;
}

/** The copy of scene `id`, typed, or `undefined` when the scene isn't in this story. */
export function sceneCopy<S extends CopySceneId>(
  copy: readonly SceneCopy[],
  id: S,
): SceneCopyOf<S> | undefined {
  return copy.find((c): c is SceneCopyOf<S> => c.sceneId === id);
}
