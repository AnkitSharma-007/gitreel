'use client';
import { UI } from '@/core/copy';
import type { Tone } from '@/core/types';
import { cn } from '@/lib/cn';

/** `Clean | Roast` segmented control (radio group semantics). */
export function ToneToggle({ tone, onChange }: { tone: Tone; onChange(t: Tone): void }) {
  const options: [Tone, string][] = [
    ['clean', UI.story.toneClean],
    ['roast', UI.story.toneRoast],
  ];
  return (
    <div
      role="radiogroup"
      aria-label={UI.story.toneToggleLabel}
      className="bg-ink-950/60 ring-paper/15 flex rounded-full p-1 ring-1 backdrop-blur"
    >
      {options.map(([value, label]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={tone === value}
          onClick={() => tone !== value && onChange(value)}
          className={cn(
            'focus-visible:outline-cyan min-h-11 min-w-16 rounded-full px-3 text-sm font-semibold transition-colors focus-visible:outline-2 motion-reduce:transition-none',
            tone === value ? 'bg-paper text-ink-950' : 'text-paper hover:bg-paper/10',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
