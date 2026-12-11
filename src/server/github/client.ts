/**
 * GitHub GraphQL client for the Wrapped query (plan §1.2 step 6, §1.3, §1.5).
 *
 * - `fetch` to `https://api.github.com/graphql` under `AbortSignal.timeout(timeoutMs)`.
 * - At most two attempts. A 5xx, network error, timeout or GraphQL execution error is
 *   retried once on a different token (when the pool has one) with `maxRepos = 25`.
 *   A 401 or 403/429 is retried once on a different token with the same query.
 * - Every outcome is reported back to the token provider via `lease.release()`:
 *   `rateLimit` from the response body (or the `x-ratelimit-*` headers), or a
 *   `TokenFailure` that drives the pool's health.
 * - Failures map to `WrappedError` codes: `NOT_FOUND` (owner null), `IS_ORGANIZATION`,
 *   `RATE_LIMITED` (with `retryAfter`), `UPSTREAM_TIMEOUT`, `UPSTREAM_ERROR`.
 */
import 'server-only';
import { GITHUB_TIMEOUT_MS } from '@/config/app';
import { isWrappedError, WrappedError } from '@/core/errors';
import type { RawGraphQLError, RawWrappedResponse } from '@/core/raw';
import type { RateMeta, TokenFailure, TokenLease, TokenProvider } from '../contracts';
import { USER_AGENT } from './app-auth';
import {
  buildVariables,
  DEFAULT_MAX_REPOS,
  GITHUB_GRAPHQL_URL,
  RETRY_MAX_REPOS,
  WRAPPED_QUERY,
} from './query';
import {
  consoleLogger,
  DEFAULT_COOLDOWN_SECONDS,
  tokenHint,
  type GitHubLogger,
} from './token-provider';

export const MAX_ATTEMPTS = 2;

export interface GraphQLRequest {
  query: string;
  variables?: Record<string, unknown>;
}

export interface GraphQLBody<T> {
  data: T | null;
  errors?: RawGraphQLError[];
}

export interface HeaderRate {
  remaining: number;
  /** ISO 8601 */
  resetAt: string;
  limit?: number;
}

/** What one HTTP attempt produced. Never contains the token. */
export type AttemptResult<T> =
  | { kind: 'ok'; status: number; body: GraphQLBody<T>; headers: Headers }
  | { kind: 'http'; status: number; headers: Headers }
  | { kind: 'invalid-body'; status: number }
  | { kind: 'timeout' }
  | { kind: 'network'; message: string }
  | { kind: 'aborted'; reason: unknown };

export interface PostOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Caller cancellation (not a timeout). */
  signal?: AbortSignal;
  endpoint?: string;
  /** Builds the timeout signal. Tests inject a fake-timer version. */
  timeoutSignal?: (ms: number) => AbortSignal;
}

/** One GraphQL POST. Classifies the result instead of throwing. */
export async function postGraphQL<T>(
  token: string,
  request: GraphQLRequest,
  options: PostOptions = {},
): Promise<AttemptResult<T>> {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const timeout = (options.timeoutSignal ?? AbortSignal.timeout)(
    options.timeoutMs ?? GITHUB_TIMEOUT_MS,
  );
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  const classifyThrow = (e: unknown): AttemptResult<T> => {
    if (options.signal?.aborted) return { kind: 'aborted', reason: options.signal.reason };
    if (timeout.aborted) return { kind: 'timeout' };
    return { kind: 'network', message: (e as Error)?.name ?? 'Error' };
  };

  let res: Response;
  try {
    res = await fetchImpl(options.endpoint ?? GITHUB_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify(request),
      signal,
    });
  } catch (e) {
    return classifyThrow(e);
  }

  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return { kind: 'http', status: res.status, headers: res.headers };
  }

  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    return classifyThrow(e);
  }
  try {
    const body = JSON.parse(text) as GraphQLBody<T>;
    if (body === null || typeof body !== 'object' || !('data' in body || 'errors' in body)) {
      return { kind: 'invalid-body', status: res.status };
    }
    return { kind: 'ok', status: res.status, body, headers: res.headers };
  } catch {
    return { kind: 'invalid-body', status: res.status };
  }
}

/** `x-ratelimit-remaining` / `x-ratelimit-reset` (epoch seconds) / `x-ratelimit-limit`. */
export function rateFromHeaders(headers: Headers): HeaderRate | undefined {
  const remaining = Number(headers.get('x-ratelimit-remaining') ?? NaN);
  const reset = Number(headers.get('x-ratelimit-reset') ?? NaN);
  if (!Number.isFinite(remaining) || !Number.isFinite(reset)) return undefined;
  const limit = Number(headers.get('x-ratelimit-limit') ?? NaN);
  return {
    remaining,
    resetAt: new Date(reset * 1_000).toISOString(),
    ...(Number.isFinite(limit) ? { limit } : {}),
  };
}

/** `retry-after` in seconds (delta-seconds or an HTTP date), if present. */
export function retryAfterFromHeaders(headers: Headers, nowMs: number): number | undefined {
  const raw = headers.get('retry-after');
  if (raw === null || raw.trim() === '') return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, (date - nowMs) / 1_000) : undefined;
}

export interface FetchWrappedOptions {
  /** Decides the query window. Defaults to the current time. */
  now?: Date;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  timeoutMs?: number;
  timeoutSignal?: (ms: number) => AbortSignal;
  endpoint?: string;
  log?: GitHubLogger;
  /** Epoch ms for `retry-after` / reset math. Defaults to `Date.now`. */
  clock?: () => number;
}

type Step =
  | { done: true; data: RawWrappedResponse }
  | {
      done: false;
      error: WrappedError;
      reduceRepos: boolean;
      retry: boolean;
      reason: TokenFailure['reason'];
    };

/**
 * Runs the Wrapped query for a (valid) login. Resolves only for `User` owners;
 * otherwise rejects with a `WrappedError` (or the caller's abort reason).
 */
export async function fetchWrapped(
  login: string,
  year: number,
  tokens: TokenProvider,
  options: FetchWrappedOptions = {},
): Promise<RawWrappedResponse> {
  const now = options.now ?? new Date();
  const clock = options.clock ?? Date.now;
  const log = options.log ?? consoleLogger;
  let maxRepos = DEFAULT_MAX_REPOS;
  let last: Extract<Step, { done: false }> | null = null;
  let lastLabel: string | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const variables = buildVariables(login, now, { year, maxRepos });
    const lease: TokenLease = last
      ? await acquireForRetry(tokens, lastLabel!, last)
      : await tokens.acquire();

    const result = await postGraphQL<RawWrappedResponse>(
      lease.token,
      { query: WRAPPED_QUERY, variables: { ...variables } },
      {
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.timeoutSignal ? { timeoutSignal: options.timeoutSignal } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.endpoint ? { endpoint: options.endpoint } : {}),
      },
    );

    if (result.kind === 'aborted') {
      lease.release({ ok: false, reason: 'timeout' });
      throw result.reason;
    }

    const step = interpret(result, lease, clock());
    if (step.done) return step.data;

    log('warn', 'github_attempt_failed', {
      source: tokenHint(lease.label, lease.token),
      attempt,
      result: result.kind,
      status: 'status' in result ? result.status : undefined,
      code: step.error.code,
      maxRepos,
      willRetry: step.retry && attempt < MAX_ATTEMPTS,
    });

    if (!step.retry) throw step.error;
    last = step;
    lastLabel = lease.label;
    if (step.reduceRepos) maxRepos = RETRY_MAX_REPOS;
  }

  throw last!.error;
}

/**
 * Checks out a token for the retry, skipping the one that failed. When the pool has no
 * other healthy token, it is asked again without the exclusion:
 * - after a timeout / 5xx (not the token's fault) the same token is reused;
 * - after a 403/429 the pool's verdict wins, because its `retryAfter` now accounts for
 *   the failed token's cooldown (or it hands the token back if that has already passed);
 * - after a 401 the original failure (`UPSTREAM_ERROR`) is surfaced.
 */
async function acquireForRetry(
  tokens: TokenProvider,
  failedLabel: string,
  last: Extract<Step, { done: false }>,
): Promise<TokenLease> {
  try {
    return await tokens.acquire({ exclude: [failedLabel] });
  } catch (e) {
    if (!isWrappedError(e) || e.code !== 'RATE_LIMITED') throw e;
    if (last.reason === 'unauthorized') throw last.error;
    try {
      return await tokens.acquire();
    } catch (again) {
      throw last.reason === 'rate-limited' ? again : last.error;
    }
  }
}

/** Maps one attempt to success or a retry decision, releasing the lease exactly once. */
function interpret(
  result: Exclude<AttemptResult<RawWrappedResponse>, { kind: 'aborted' }>,
  lease: TokenLease,
  nowMs: number,
): Step {
  const fail = (
    failure: Omit<TokenFailure, 'ok'>,
    error: WrappedError,
    flags: { retry: boolean; reduceRepos: boolean },
  ): Step => {
    lease.release({ ok: false, ...failure });
    return { done: false, error, reason: failure.reason, ...flags };
  };

  switch (result.kind) {
    case 'timeout':
      return fail(
        { reason: 'timeout' },
        new WrappedError('UPSTREAM_TIMEOUT', { message: 'GitHub request timed out' }),
        { retry: true, reduceRepos: true },
      );
    case 'network':
      return fail(
        { reason: 'upstream' },
        new WrappedError('UPSTREAM_ERROR', { message: `network error (${result.message})` }),
        { retry: true, reduceRepos: true },
      );
    case 'invalid-body':
      return fail(
        { reason: 'upstream', status: result.status },
        new WrappedError('UPSTREAM_ERROR', { message: 'GitHub returned an unreadable body' }),
        { retry: true, reduceRepos: true },
      );
    case 'http':
      return interpretHttp(result.status, result.headers, nowMs, fail);
    case 'ok':
      break;
  }

  const { body, headers } = result;
  const data = body.data;
  const errors = body.errors ?? [];
  const headerRate = rateFromHeaders(headers);

  if (errors.some((e) => e.type === 'RATE_LIMITED')) {
    return rateLimitedFailure(429, headers, headerRate, nowMs, fail);
  }

  const meta: RateMeta = {
    ok: true,
    remaining: data?.rateLimit?.remaining ?? headerRate?.remaining ?? Number.NaN,
    resetAt: data?.rateLimit?.resetAt ?? headerRate?.resetAt ?? '',
    ...(data?.rateLimit ? { cost: data.rateLimit.cost } : {}),
    ...(headerRate?.limit !== undefined ? { limit: headerRate.limit } : {}),
  };
  lease.release(meta);

  const ownerErrors = errors.filter((e) => e.path?.[0] === 'owner');
  const onlyNotFound = errors.length > 0 && errors.every((e) => e.type === 'NOT_FOUND');

  if (data?.owner?.__typename === 'Organization') {
    return terminal(new WrappedError('IS_ORGANIZATION'));
  }
  if (data && data.owner === null && (ownerErrors.length === 0 || onlyNotFound)) {
    return terminal(new WrappedError('NOT_FOUND'));
  }
  if (!data && onlyNotFound) return terminal(new WrappedError('NOT_FOUND'));

  if (errors.length > 0 || !data) {
    // Typically "Something went wrong while executing your query" (a GitHub-side
    // timeout on big contribution collections): retry with fewer repositories.
    return {
      done: false,
      error: new WrappedError('UPSTREAM_ERROR', {
        message: `GraphQL errors: ${errors.map((e) => e.type ?? 'UNKNOWN').join(', ') || 'no data'}`,
      }),
      reason: 'upstream',
      retry: true,
      reduceRepos: true,
    };
  }

  if (data.owner?.__typename !== 'User') return terminal(new WrappedError('NOT_FOUND'));
  if (!data.owner.contributionsCollection || !data.mergedPRs) {
    return terminal(new WrappedError('UPSTREAM_ERROR', { message: 'incomplete GraphQL data' }));
  }
  return { done: true, data };
}

function terminal(error: WrappedError): Step {
  return { done: false, error, reason: 'upstream', retry: false, reduceRepos: false };
}

type Fail = (
  failure: Omit<TokenFailure, 'ok'>,
  error: WrappedError,
  flags: { retry: boolean; reduceRepos: boolean },
) => Step;

function interpretHttp(status: number, headers: Headers, nowMs: number, fail: Fail): Step {
  if (status === 401) {
    return fail(
      { reason: 'unauthorized', status },
      new WrappedError('UPSTREAM_ERROR', { message: 'GitHub rejected the token (401)' }),
      { retry: true, reduceRepos: false },
    );
  }
  if (status === 403 || status === 429) {
    return rateLimitedFailure(status, headers, rateFromHeaders(headers), nowMs, fail);
  }
  if (status >= 500) {
    return fail(
      { reason: 'upstream', status },
      new WrappedError('UPSTREAM_ERROR', { message: `GitHub HTTP ${status}` }),
      { retry: true, reduceRepos: true },
    );
  }
  // Other 4xx (400, 422, …) are deterministic: retrying would not help.
  return fail(
    { reason: 'upstream', status },
    new WrappedError('UPSTREAM_ERROR', { message: `GitHub HTTP ${status}` }),
    { retry: false, reduceRepos: false },
  );
}

function rateLimitedFailure(
  status: number,
  headers: Headers,
  rate: HeaderRate | undefined,
  nowMs: number,
  fail: Fail,
): Step {
  const retryAfterSeconds = retryAfterFromHeaders(headers, nowMs);
  const untilReset =
    rate && rate.remaining <= 0 ? (Date.parse(rate.resetAt) - nowMs) / 1_000 : undefined;
  const retryAfter = retryAfterSeconds ?? untilReset ?? DEFAULT_COOLDOWN_SECONDS;
  return fail(
    {
      reason: 'rate-limited',
      status,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      ...(rate ? { rate: { remaining: rate.remaining, resetAt: rate.resetAt } } : {}),
    },
    new WrappedError('RATE_LIMITED', { message: `GitHub rate limit (${status})`, retryAfter }),
    { retry: true, reduceRepos: false },
  );
}
