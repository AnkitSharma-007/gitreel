import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { TARGET_YEAR } from '@/config/app';
import type { RawGraphQLEnvelope } from '@/core/raw';
import type { TokenSource } from '@/server/contracts';
import type { GitHubLogger } from '@/server/github/token-provider';

export const YEAR = TARGET_YEAR;
/** Mid-year "now" for the query window. */
export const NOW = new Date(Date.UTC(YEAR, 5, 15, 12, 0, 0));

/** Fake secrets: long enough to look real, unique enough to grep for. */
export const TOKENS = [
  'github_pat_TESTONE_0123456789abcdefghijklmnopqrstuvwxyzAAA1',
  'github_pat_TESTTWO_0123456789abcdefghijklmnopqrstuvwxyzBBB2',
  'github_pat_TESTTHREE_0123456789abcdefghijklmnopqrstuvwxyzCCC3',
] as const;

const fixturesDir = fileURLToPath(new URL('../../../fixtures/github/', import.meta.url));

export function loadFixture(name: string): RawGraphQLEnvelope {
  return JSON.parse(readFileSync(`${fixturesDir}${name}.json`, 'utf8')) as RawGraphQLEnvelope;
}

export function staticSource(label: string, token: string): TokenSource {
  return { label, getToken: () => Promise.resolve(token) };
}

export function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  });
}

export function emptyResponse(status: number, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : '{"message":"error"}', { status, headers });
}

export interface RecordedCall {
  url: string;
  token: string | null;
  body: { query?: string; variables?: Record<string, unknown> } | null;
  headers: Headers;
}

/** A `fetch` mock that records calls and answers with `handler`. */
export function mockFetch(
  handler: (call: RecordedCall, index: number, init: RequestInit) => Response | Promise<Response>,
): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    const auth = headers.get('authorization');
    const call: RecordedCall = {
      url: String(input),
      token: auth ? auth.replace(/^(bearer|Bearer)\s+/, '') : null,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
      headers,
    };
    calls.push(call);
    return handler(call, calls.length - 1, init);
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

/** A fetch answer that waits `ms` (fake-timer friendly) and honors the abort signal. */
export function delayedResponse(
  ms: number,
  init: RequestInit,
  make: () => Response,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const signal = init.signal;
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => resolve(make()), ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

/** `AbortSignal.timeout` built on `setTimeout`, so `vi.useFakeTimers()` drives it. */
export function fakeTimeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(
    () => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')),
    ms,
  );
  return controller.signal;
}

export interface LogLine {
  level: string;
  event: string;
  fields: Record<string, unknown>;
}

export function captureLogger(): { log: GitHubLogger; lines: LogLine[]; text: () => string } {
  const lines: LogLine[] = [];
  return {
    log: (level, event, fields = {}) => lines.push({ level, event, fields }),
    lines,
    text: () => JSON.stringify(lines),
  };
}
