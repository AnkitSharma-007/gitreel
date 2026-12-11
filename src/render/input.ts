/**
 * `buildRenderInput` (plan §1.6): `WrappedStats` + tone + ratio + tier + assets →
 * `RenderInput`. Pure: copy comes from `resolveCopy`, nothing touches the network.
 */
import { APP_NAME, getSiteUrl, TARGET_YEAR } from '@/config/app';
import { resolveCopy, siteHostFromUrl } from '@/core/copy';
import type { CopyOptions } from '@/core/copy/types';
import type { Ratio, Tone, WrappedStats } from '@/core/types';
import { createAssets } from './assets';
import { layoutSpec } from './layout';
import { createPalette } from './palette';
import { seedFor } from './prng';
import type { TimelineVariant } from './timeline';
import type { RenderAssets, RenderInput, RenderTier, RenderVariant, Tier } from './types';

export interface BuildInputOptions {
  /** Default `TARGET_YEAR`. */
  year?: number;
  /** Default: host of `getSiteUrl()`. */
  siteHost?: string;
  appName?: string;
  overflow?: CopyOptions['overflow'];
}

/** The renderable tier of any tier (`D` renders with the Lite look unless told otherwise). */
export function renderTierOf(tier: Tier): RenderTier {
  return tier === 'D' ? 'C' : tier;
}

export function renderVariantOf(stats: WrappedStats): RenderVariant {
  return stats.flags.lowActivity ? 'low' : 'full';
}

/** `RenderVariant` → the `timeline.ts` variant. */
export function timelineVariant(v: RenderVariant): TimelineVariant {
  return v === 'low' ? 'low-activity' : 'full';
}

export function buildRenderInput(
  stats: WrappedStats,
  tone: Tone,
  ratio: Ratio,
  tier: Tier,
  assets?: RenderAssets,
  opts: BuildInputOptions = {},
): RenderInput {
  const seed = seedFor(stats.profile.login);
  const copy = resolveCopy(stats, tone, {
    year: opts.year ?? TARGET_YEAR,
    siteHost: opts.siteHost ?? siteHostFromUrl(getSiteUrl()),
    appName: opts.appName ?? APP_NAME,
    overflow: opts.overflow ?? 'truncate',
  });
  return {
    stats,
    copy,
    tone,
    palette: createPalette(tone, stats.archetype.id),
    layout: layoutSpec(ratio),
    tier: renderTierOf(tier),
    assets: assets ?? createAssets(seed),
    variant: renderVariantOf(stats),
    seed,
  };
}

/** A copy of `input` safe to `postMessage` (drops the debug sink; the avatar is cloned). */
export function cloneableInput(input: RenderInput): RenderInput {
  const { debug: _debug, ...rest } = input;
  return rest;
}
