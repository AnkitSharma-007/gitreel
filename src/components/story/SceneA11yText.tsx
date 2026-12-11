'use client';
import type { SceneCopy } from '@/core/copy';
import type { WrappedStats } from '@/core/types';
import { a11yText } from './story-model';

/**
 * Visually hidden `aria-live="polite"` mirror of the current scene's copy (with the
 * numbers the scene draws), so screen readers hear each scene as it appears (§5.5).
 */
export function SceneA11yText({
  copy,
  stats,
}: {
  copy: SceneCopy | undefined;
  stats: WrappedStats;
}) {
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only">
      {a11yText(copy, stats)}
    </div>
  );
}
