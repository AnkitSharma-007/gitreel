/**
 * TEMPORARY debug view (P05): shows the raw `WrappedStats` JSON or the error code.
 * P11 replaces this file with the real story page.
 *
 * Redirects (308) to the canonical login case returned by GitHub.
 */
import type { Route } from 'next';
import { headers } from 'next/headers';
import { permanentRedirect } from 'next/navigation';
import { clientIpFrom } from '@/server/ratelimit';
import { getWrappedService } from '@/server/wrapped-service';

export const maxDuration = 15;

export default async function WrappedDebugPage({ params }: PageProps<'/[username]'>) {
  const { username } = await params;
  const result = await getWrappedService().get(username, {
    clientIp: clientIpFrom(await headers()),
  });

  if (result.ok && result.login !== username) {
    permanentRedirect(`/${encodeURIComponent(result.login)}` as Route);
  }

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-10">
      <header className="flex flex-wrap items-baseline gap-3">
        <h1 className="font-display text-3xl font-extrabold tracking-tight">{result.login}</h1>
        <span className="text-paper-64 font-mono text-sm">debug view · cache: {result.cache}</span>
      </header>
      {result.ok ? (
        <pre className="bg-ink-900 overflow-x-auto rounded-xl p-4 font-mono text-xs leading-relaxed">
          {JSON.stringify(result.stats, null, 2)}
        </pre>
      ) : (
        <p className="font-mono text-lg">
          error: <strong>{result.error.code}</strong>
          {result.error.retryAfter !== undefined
            ? ` (retry in ${result.error.retryAfter} s)`
            : null}
        </p>
      )}
    </main>
  );
}
