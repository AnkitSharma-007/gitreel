/**
 * `LiveGitHubSource`: the real GitHub GraphQL source behind `WrappedDataSource`
 * (plan §1.2 step 6). One query per lookup; the retry policy and error mapping live in
 * `client.ts`, token health in `token-provider.ts`.
 *
 * The timeout is `GITHUB_TIMEOUT_MS` from the environment (default 8000 ms).
 */
import 'server-only';
import { GITHUB_TIMEOUT_MS } from '@/config/app';
import type { RawWrappedResponse } from '@/core/raw';
import type { FetchRawOptions, TokenProvider, WrappedDataSource } from '../contracts';
import { fetchWrapped, type FetchWrappedOptions } from './client';
import type { GitHubLogger } from './token-provider';

export interface LiveGitHubSourceOptions {
  fetch?: typeof fetch;
  /** Per-attempt timeout. Defaults to `GITHUB_TIMEOUT_MS` (env, then config default). */
  timeoutMs?: number;
  timeoutSignal?: (ms: number) => AbortSignal;
  endpoint?: string;
  log?: GitHubLogger;
  clock?: () => number;
}

/** `GITHUB_TIMEOUT_MS` from env when it is a positive integer, else the config default. */
export function timeoutFromEnv(raw: string | undefined = process.env.GITHUB_TIMEOUT_MS): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== '' && Number.isInteger(n) && n > 0
    ? n
    : GITHUB_TIMEOUT_MS;
}

export class LiveGitHubSource implements WrappedDataSource {
  readonly kind = 'live' as const;

  private readonly options: FetchWrappedOptions;

  constructor(options: LiveGitHubSourceOptions = {}) {
    this.options = { ...options, timeoutMs: options.timeoutMs ?? timeoutFromEnv() };
  }

  fetchRaw(
    login: string,
    year: number,
    tokens: TokenProvider,
    options: FetchRawOptions = {},
  ): Promise<RawWrappedResponse> {
    return fetchWrapped(login, year, tokens, {
      ...this.options,
      ...(options.now ? { now: options.now } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  }
}
