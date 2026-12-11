'use client';
import { forwardRef, useImperativeHandle, useRef } from 'react';
import { UI } from '@/core/copy';
import { SCENES, type TimelineVariant } from '@/render/timeline';

export interface ProgressBarsHandle {
  /** Sets every segment's fill for story time `t` (called per frame; no React render). */
  update(t: number): void;
}

/** Fill (0–1) of each segment at story time `t`. Pure. */
export function segmentFills(t: number, variant: TimelineVariant): number[] {
  return SCENES[variant].map((s) => Math.min(1, Math.max(0, (t - s.start) / s.duration)));
}

/**
 * One segment per scene (7, or 4 on the low-activity path). The active fill is a
 * `transform: scaleX()` driven by the clock (no layout work); each segment is a
 * ≥ 44 px tall seek target.
 */
export const ProgressBars = forwardRef<
  ProgressBarsHandle,
  { variant: TimelineVariant; onSeek(index: number): void; current: number }
>(function ProgressBars({ variant, onSeek, current }, ref) {
  const fills = useRef<(HTMLSpanElement | null)[]>([]);
  const scenes = SCENES[variant];

  useImperativeHandle(
    ref,
    () => ({
      update(t: number) {
        const values = segmentFills(t, variant);
        for (let i = 0; i < values.length; i++) {
          const el = fills.current[i];
          if (el) el.style.transform = `scaleX(${values[i]})`;
        }
      },
    }),
    [variant],
  );

  return (
    <ol className="flex gap-1">
      {scenes.map((s, i) => (
        <li key={s.id} className="flex-1">
          <button
            type="button"
            aria-label={UI.story.sceneOf(i + 1, scenes.length)}
            aria-current={i === current ? 'step' : undefined}
            onClick={() => onSeek(i)}
            className="group focus-visible:outline-cyan flex h-11 w-full items-center rounded focus-visible:outline-2"
          >
            <span className="bg-paper/25 relative block h-[3px] w-full overflow-hidden rounded-full">
              <span
                ref={(el) => {
                  fills.current[i] = el;
                }}
                className="bg-paper absolute inset-0 origin-left will-change-transform"
                style={{ transform: 'scaleX(0)' }}
              />
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
});
