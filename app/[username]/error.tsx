'use client';
/**
 * Transient lookup failures (`RATE_LIMITED` with a countdown, `UPSTREAM_*` with retry).
 * The page throws them so the ISR cache never stores an error page; the code and
 * `retryAfter` arrive in the error digest. Retry re-renders the page on the server.
 */
import { useParams } from 'next/navigation';
import { StateView } from '@/components/states/StateView';
import { outcomeFromError } from '@/components/states/outcome';

export default function UserPageError({ error, retry }: { error: unknown; retry: () => void }) {
  const params = useParams<{ username: string }>();
  const login = typeof params?.username === 'string' ? params.username : '';
  return <StateView outcome={outcomeFromError(error, login)} onRetry={retry} />;
}
