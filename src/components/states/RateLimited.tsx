'use client';
import { useEffect, useState } from 'react';
import { UI } from '@/core/copy';
import { Button } from '@/components/ui/Button';
import { StateLayout } from './StateLayout';

/** Seconds left of a `retryAfter` countdown started at `startMs`. */
export function secondsLeft(retryAfter: number, startMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil(retryAfter - (nowMs - startMs) / 1000));
}

/** Rate-limited state with a live countdown from `retryAfter`, then a retry button. */
export function RateLimited({ retryAfter, onRetry }: { retryAfter: number; onRetry?(): void }) {
  const s = UI.states.rateLimited;
  const [left, setLeft] = useState(Math.max(0, Math.ceil(retryAfter)));

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => {
      const next = secondsLeft(retryAfter, start, Date.now());
      setLeft(next);
      if (next === 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [retryAfter]);

  const ready = left === 0;
  return (
    <StateLayout title={s.title} body={<p>{s.body}</p>}>
      <Button
        size="lg"
        disabled={!ready}
        onClick={() => (onRetry ? onRetry() : window.location.reload())}
      >
        <span aria-live="polite" className="tabular-nums">
          {ready ? s.ready : s.countdown(left)}
        </span>
      </Button>
    </StateLayout>
  );
}
