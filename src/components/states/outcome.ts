/**
 * What `/[username]` shows for a lookup result: the story or one of the state pages.
 * Pure (no React), so the mapping is unit-tested on its own (tests/unit/story).
 *
 * Transient failures (`RATE_LIMITED`, `UPSTREAM_*`) must never be baked into the ISR
 * page cache: the page throws them (`transientError`) instead of rendering them, and
 * `app/[username]/error.tsx` decodes the error digest back into an outcome. Next.js
 * keeps a thrown error's own `digest`, in production too, so the code and `retryAfter`
 * survive while the message is redacted.
 */
import { FEATURED_PROFILES } from '@/config/featured';
import { isTransientErrorCode, isWrappedErrorCode, type WrappedErrorCode } from '@/core/errors';
import type { WrappedStats } from '@/core/types';
import { parseLoginInput } from '@/core/username';

export type Outcome =
  | { kind: 'story'; stats: WrappedStats }
  | { kind: 'low-activity'; stats: WrappedStats }
  | { kind: 'invalid-username'; requested: string; suggestion: string | null }
  | { kind: 'not-found'; login: string; suggestion: string | null }
  | { kind: 'organization'; login: string }
  | { kind: 'rate-limited'; login: string; retryAfter: number }
  | { kind: 'upstream-error'; login: string; code: 'UPSTREAM_ERROR' | 'UPSTREAM_TIMEOUT' }
  /** `FEATURED_ONLY` kill switch (P16): an uncached lookup was refused. */
  | { kind: 'busy'; login: string };

export type StateOutcome = Exclude<Outcome, { kind: 'story' | 'low-activity' }>;

/** The subset of `WrappedResult` (src/server/wrapped-service.ts) the page needs. */
export type LookupResult =
  | { ok: true; login: string; stats: WrappedStats }
  | {
      ok: false;
      login: string;
      error: { code: WrappedErrorCode; retryAfter?: number };
      busy?: boolean;
    };

/** Used when a 429 carries no `retryAfter`. */
export const DEFAULT_RETRY_AFTER = 30;

/**
 * "Did you mean" for case differences only (Phase 4): a known login that equals
 * `login` ignoring case but is spelled differently.
 */
export function caseSuggestion(
  login: string,
  known: readonly string[] = FEATURED_PROFILES.map((p) => p.login),
): string | null {
  const lower = login.toLowerCase();
  return known.find((k) => k.toLowerCase() === lower && k !== login) ?? null;
}

/** For an invalid segment like `@octocat` or `github.com/octocat`: the login it contains. */
export function invalidSuggestion(requested: string): string | null {
  const parsed = parseLoginInput(requested);
  return parsed && parsed !== requested ? parsed : null;
}

export function outcomeOf(result: LookupResult): Outcome {
  if (result.ok) {
    return result.stats.flags.lowActivity
      ? { kind: 'low-activity', stats: result.stats }
      : { kind: 'story', stats: result.stats };
  }
  if (result.busy) return { kind: 'busy', login: result.login };
  return errorOutcome(result.login, result.error.code, result.error.retryAfter);
}

export function errorOutcome(
  login: string,
  code: WrappedErrorCode,
  retryAfter?: number,
): StateOutcome {
  switch (code) {
    case 'INVALID_USERNAME':
      return { kind: 'invalid-username', requested: login, suggestion: invalidSuggestion(login) };
    case 'NOT_FOUND':
      return { kind: 'not-found', login, suggestion: caseSuggestion(login) };
    case 'IS_ORGANIZATION':
      return { kind: 'organization', login };
    case 'RATE_LIMITED':
      return {
        kind: 'rate-limited',
        login,
        retryAfter: retryAfter !== undefined && retryAfter >= 0 ? retryAfter : DEFAULT_RETRY_AFTER,
      };
    case 'UPSTREAM_ERROR':
    case 'UPSTREAM_TIMEOUT':
      return { kind: 'upstream-error', login, code };
  }
}

/** Whether the outcome must not be cached (thrown by the page, see the file comment). */
export function isTransientOutcome(o: Outcome): boolean {
  return o.kind === 'rate-limited' || o.kind === 'upstream-error' || o.kind === 'busy';
}

// ── Digest transport for transient errors ────────────────────────────────

export const TRANSIENT_DIGEST_PREFIX = 'GITREEL_TRANSIENT';
/** Digest of the busy error (`FEATURED_ONLY`). */
export const BUSY_DIGEST = 'GITREEL_BUSY';

/** The error the page throws for a transient outcome (busy, or a transient error code). */
export function transientErrorFor(
  outcome: Outcome,
  error: { code: WrappedErrorCode; retryAfter?: number },
): Error & { digest: string } {
  return outcome.kind === 'busy'
    ? Object.assign(new Error('Busy: featured-only mode'), { digest: BUSY_DIGEST })
    : transientError(error.code, error.retryAfter);
}

/** `GITREEL_TRANSIENT;{code};{retryAfter}` (retryAfter may be empty). */
export function transientDigest(code: WrappedErrorCode, retryAfter?: number): string {
  return `${TRANSIENT_DIGEST_PREFIX};${code};${retryAfter ?? ''}`;
}

export function parseTransientDigest(
  digest: unknown,
): { code: WrappedErrorCode; retryAfter?: number } | null {
  if (typeof digest !== 'string') return null;
  const [prefix, code, retry] = digest.split(';');
  if (prefix !== TRANSIENT_DIGEST_PREFIX || !isWrappedErrorCode(code)) return null;
  if (!isTransientErrorCode(code)) return null;
  const n = retry ? Number(retry) : NaN;
  return Number.isFinite(n) && n >= 0 ? { code, retryAfter: n } : { code };
}

/** The error the page throws for a transient failure. */
export function transientError(
  code: WrappedErrorCode,
  retryAfter?: number,
): Error & { digest: string } {
  return Object.assign(new Error(`Transient lookup failure: ${code}`), {
    digest: transientDigest(code, retryAfter),
  });
}

/**
 * The outcome `error.tsx` shows for a caught error. Unknown errors (not ours) read as a
 * generic upstream error with a retry.
 */
export function outcomeFromError(error: unknown, login: string): StateOutcome {
  const digest = (error as { digest?: unknown } | null)?.digest;
  if (digest === BUSY_DIGEST) return { kind: 'busy', login };
  const parsed = parseTransientDigest(digest);
  return parsed
    ? errorOutcome(login, parsed.code, parsed.retryAfter)
    : { kind: 'upstream-error', login, code: 'UPSTREAM_ERROR' };
}
