/**
 * Scene registry: every timeline scene id → its `SceneModule`.
 *
 * P13 swaps `opener`, `heatwave`, `streak`, `stack`; P14 swaps `impact`, `archetype`,
 * `finale`, `quiet`. Swap an entry by importing your module and replacing the
 * placeholder on its line; nothing else changes.
 */
import type { SceneId } from '../timeline';
import type { SceneModule, SceneRegistry } from '../types';
import { opener } from './01-opener';
import { heatwave } from './02-heatwave';
import { streak } from './03-streak';
import { stack } from './04-stack';
import { impact } from './05-impact';
import { archetype } from './06-archetype';
import { finale } from './07-finale';
import { quiet } from './low-activity';

export const SCENE_REGISTRY: SceneRegistry = Object.freeze({
  opener: opener as SceneModule, // P13: 01-opener.ts
  heatwave: heatwave as SceneModule, // P13: 02-heatwave.ts
  streak: streak as SceneModule, // P13: 03-streak.ts
  stack: stack as SceneModule, // P13: 04-stack.ts
  impact: impact as SceneModule, // P14: 05-impact.ts
  archetype: archetype as SceneModule, // P14: 06-archetype.ts
  finale: finale as SceneModule, // P14: 07-finale.ts
  quiet: quiet as SceneModule, // P14: low-activity.ts
} satisfies Record<SceneId, SceneModule>);

/** The module for a scene id. */
export function sceneModule(id: SceneId, registry: SceneRegistry = SCENE_REGISTRY): SceneModule {
  return registry[id];
}

/** A registry where every id renders `module` (dev-only demo scenes, e.g. P10's). */
export function soloRegistry(module: SceneModule): SceneRegistry {
  return Object.freeze({
    opener: module,
    heatwave: module,
    streak: module,
    stack: module,
    impact: module,
    archetype: module,
    finale: module,
    quiet: module,
  });
}

/** File key of a scene for design frames / golden names (`01-opener`, …, `low-activity`). */
export const SCENE_FILE_KEYS: Readonly<Record<SceneId, string>> = Object.freeze({
  opener: '01-opener',
  heatwave: '02-heatwave',
  streak: '03-streak',
  stack: '04-stack',
  impact: '05-impact',
  archetype: '06-archetype',
  finale: '07-finale',
  quiet: 'low-activity',
});

export { PLACEHOLDER_SCENES, createPlaceholderScene, placeholderLayout } from './_placeholder';
