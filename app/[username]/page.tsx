/**
 * `/[username]`: the story page (plan §1.2, Phase 4).
 *
 * - RSC: `WrappedService.get` → `WrappedStats` inlined into the payload (no client fetch).
 * - Canonical case: 308 to GitHub's spelling of the login.
 * - ISR for every path at runtime (`generateStaticParams` → `[]`, 12 h revalidate, a
 *   cost guard from §10.4). Request-time APIs (`headers()`, `searchParams`) are not used,
 *   so the per-IP limiter applies to `/api/wrapped` only; `?tone=` is read on the client.
 * - Transient failures (`RATE_LIMITED`, `UPSTREAM_*`) are thrown so ISR never caches
 *   them; `error.tsx` shows the matching state from the error digest.
 */
import type { Route } from 'next';
import { permanentRedirect } from 'next/navigation';
import { Suspense } from 'react';
import { StateView } from '@/components/states/StateView';
import { isTransientOutcome, outcomeOf, transientError } from '@/components/states/outcome';
import { StorySkeleton } from '@/components/story/StorySkeleton';
import { WrappedExperience } from '@/components/story/WrappedExperience';
import { getWrappedService } from '@/server/wrapped-service';

export const revalidate = 43200;
export const maxDuration = 15;

export function generateStaticParams(): { username: string }[] {
  return [];
}

function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export default async function UserPage({ params }: PageProps<'/[username]'>) {
  const username = decodeSegment((await params).username);
  const result = await getWrappedService().get(username);

  if (result.ok && result.login !== username) {
    permanentRedirect(`/${encodeURIComponent(result.login)}` as Route);
  }

  const outcome = outcomeOf(result);
  if (outcome.kind === 'story' || outcome.kind === 'low-activity') {
    return (
      <Suspense fallback={<StorySkeleton />}>
        <WrappedExperience stats={outcome.stats} />
      </Suspense>
    );
  }
  if (isTransientOutcome(outcome) && !result.ok) {
    throw transientError(result.error.code, result.error.retryAfter);
  }
  return <StateView outcome={outcome} />;
}
