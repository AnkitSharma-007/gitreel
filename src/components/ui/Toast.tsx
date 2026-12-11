'use client';
import { useEffect } from 'react';

/** A small, polite status toast that hides itself after `durationMs`. */
export function Toast({
  message,
  onDone,
  durationMs = 4000,
}: {
  message: string | null;
  onDone(): void;
  durationMs?: number;
}) {
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(onDone, durationMs);
    return () => clearTimeout(id);
  }, [message, onDone, durationMs]);

  return (
    <div role="status" aria-live="polite" className="pointer-events-none">
      {message ? (
        <p className="bg-ink-900/90 text-paper ring-ink-700 rounded-xl px-4 py-2.5 text-sm font-medium shadow-lg ring-1 backdrop-blur">
          {message}
        </p>
      ) : null}
    </div>
  );
}
