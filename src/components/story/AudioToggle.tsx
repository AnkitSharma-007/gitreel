'use client';
import { UI } from '@/core/copy';
import { cn } from '@/lib/cn';

/** Music on/off (a toggle button). Starting audio needs this tap: autoplay is never used. */
export function AudioToggle({ on, onToggle }: { on: boolean; onToggle(): void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? UI.story.musicOn : UI.story.musicOff}
      title={on ? UI.story.musicOn : UI.story.musicOff}
      onClick={onToggle}
      className={cn(
        'focus-visible:outline-cyan bg-ink-950/60 ring-paper/15 flex size-11 items-center justify-center rounded-full ring-1 backdrop-blur focus-visible:outline-2',
        on ? 'text-volt' : 'text-paper',
      )}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M11 5 6 9H3v6h3l5 4V5Z" fill="currentColor" stroke="none" />
        {on ? (
          <>
            <path d="M15.5 8.5a5 5 0 0 1 0 7" />
            <path d="M18.5 5.5a9 9 0 0 1 0 13" />
          </>
        ) : (
          <path d="m16 9 5 6m0-6-5 6" />
        )}
      </svg>
    </button>
  );
}
