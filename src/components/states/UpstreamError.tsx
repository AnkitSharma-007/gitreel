'use client';
import { useState } from 'react';
import { UI } from '@/core/copy';
import { Button, ButtonLink } from '@/components/ui/Button';
import { StateLayout } from './StateLayout';

/** GitHub failed or timed out: retry re-renders the page on the server. */
export function UpstreamError({ onRetry }: { onRetry?(): void }) {
  const s = UI.states.upstreamError;
  const [busy, setBusy] = useState(false);
  return (
    <StateLayout title={s.title} body={<p>{s.body}</p>}>
      <Button
        size="lg"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          if (onRetry) onRetry();
          else window.location.reload();
        }}
      >
        {s.action}
      </Button>
      <ButtonLink href="/" size="lg" variant="secondary">
        {UI.states.notFound.action}
      </ButtonLink>
    </StateLayout>
  );
}
