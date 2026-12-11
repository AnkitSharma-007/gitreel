/**
 * `PoolTokenProvider`: a health-aware round-robin pool over `TokenSource`s
 * (plan §1.5). One source per `GITHUB_TOKENS` entry (`pat#1`, `pat#2`, …) plus the
 * optional GitHub App source (`app`).
 *
 * Selection starts at a random index and goes round-robin, skipping sources that are
 * disabled, cooling down, or below `MIN_REMAINING` points before their reset. Health
 * is per function instance; GitHub's counters (returned on every call) are authoritative.
 *
 * Token hygiene: logs carry only the source label and the last 4 characters of a token
 * (`tokenHint`). Tokens never appear in errors or in `health()`.
 */
import 'server-only';
import { WrappedError } from '@/core/errors';
import type {
  AcquireOptions,
  TokenLease,
  TokenOutcome,
  TokenProvider,
  TokenSource,
} from '../contracts';
import { decodePrivateKeyBase64, GitHubAppTokenSource } from './app-auth';

/** Skip a source whose `remaining` is below this until its `resetAt` passes. */
export const MIN_REMAINING = 50;
/** Cooldown after a 403/429 without `retry-after`, or after a failed App mint. */
export const DEFAULT_COOLDOWN_SECONDS = 60;
/** `retryAfter` when no source can ever recover on its own (all disabled). */
const ALL_DISABLED_RETRY_AFTER_SECONDS = 60;

// ── Logging ─────────────────────────────────────────────────────────────

export type GitHubLogLevel = 'info' | 'warn' | 'error';
/** Structured log sink. Fields must never contain token or key material. */
export type GitHubLogger = (
  level: GitHubLogLevel,
  event: string,
  fields?: Record<string, unknown>,
) => void;

export const consoleLogger: GitHubLogger = (level, event, fields = {}) => {
  const line = JSON.stringify({ level, scope: 'github', event, ...fields });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
};

export const silentLogger: GitHubLogger = () => {};

/** `pat#1…abcd`: the label plus the last 4 characters, never more. */
export function tokenHint(label: string, token: string): string {
  return token.length >= 12 ? `${label}…${token.slice(-4)}` : `${label}…****`;
}

// ── Sources ─────────────────────────────────────────────────────────────

/** A fine-grained PAT. */
export class StaticTokenSource implements TokenSource {
  readonly label: string;
  readonly #token: string;

  constructor(label: string, token: string) {
    this.label = label;
    this.#token = token;
  }

  getToken(): Promise<string> {
    return Promise.resolve(this.#token);
  }

  toJSON(): { label: string } {
    return { label: this.label };
  }
}

// ── Pool ────────────────────────────────────────────────────────────────

/** Non-secret health snapshot of one source (diagnostics, tests). */
export interface SourceHealth {
  label: string;
  /** Last known remaining points, `null` when unknown or after `resetAt` passed. */
  remaining: number | null;
  /** Epoch ms of the last known reset, `null` when unknown. */
  resetAt: number | null;
  limit: number | null;
  /** Epoch ms; 0 when not cooling down. */
  coolDownUntil: number;
  disabled: boolean;
}

interface Health {
  remaining: number | null;
  resetAt: number | null;
  limit: number | null;
  coolDownUntil: number;
  disabled: boolean;
  /** Consecutive 401s (App sources re-mint once before being disabled). */
  authFailures: number;
  /** Last 4 chars of the most recent token, for logs. */
  hint: string;
}

export interface PoolTokenProviderOptions {
  /** Epoch ms. Defaults to `Date.now`. */
  clock?: () => number;
  /** [0, 1). Picks the random start index. Defaults to `Math.random`. */
  random?: () => number;
  log?: GitHubLogger;
}

export class PoolTokenProvider implements TokenProvider {
  readonly scope = 'public' as const;

  private readonly sources: readonly TokenSource[];
  private readonly health: Health[];
  private readonly clock: () => number;
  private readonly log: GitHubLogger;
  private cursor: number;

  constructor(sources: readonly TokenSource[], options: PoolTokenProviderOptions = {}) {
    if (sources.length === 0) throw new Error('PoolTokenProvider needs at least one token source');
    const labels = new Set(sources.map((s) => s.label));
    if (labels.size !== sources.length) throw new Error('token source labels must be unique');
    this.sources = sources;
    this.health = sources.map((s) => ({
      remaining: null,
      resetAt: null,
      limit: null,
      coolDownUntil: 0,
      disabled: false,
      authFailures: 0,
      hint: `${s.label}…????`,
    }));
    this.clock = options.clock ?? Date.now;
    this.log = options.log ?? consoleLogger;
    const random = options.random ?? Math.random;
    this.cursor = Math.min(sources.length - 1, Math.floor(random() * sources.length));
  }

  get labels(): string[] {
    return this.sources.map((s) => s.label);
  }

  /** Non-secret health of every source. */
  snapshot(): SourceHealth[] {
    const now = this.clock();
    return this.sources.map((s, i) => {
      const h = this.refresh(i, now);
      return {
        label: s.label,
        remaining: h.remaining,
        resetAt: h.resetAt,
        limit: h.limit,
        coolDownUntil: h.coolDownUntil > now ? h.coolDownUntil : 0,
        disabled: h.disabled,
      };
    });
  }

  async acquire(options: AcquireOptions = {}): Promise<TokenLease> {
    const exclude = new Set(options.exclude ?? []);
    const n = this.sources.length;

    for (let step = 0; step < n; step++) {
      const i = (this.cursor + step) % n;
      const source = this.sources[i]!;
      if (exclude.has(source.label)) continue;
      const now = this.clock();
      if (!this.isHealthy(i, now)) continue;

      let token: string;
      try {
        token = await source.getToken(new Date(now));
      } catch (e) {
        // E.g. the App mint failed: cool this source down and try the next one.
        const h = this.health[i]!;
        h.coolDownUntil = now + DEFAULT_COOLDOWN_SECONDS * 1_000;
        this.log('warn', 'token_source_unavailable', {
          source: source.label,
          error: (e as Error)?.message ?? 'unknown',
          status: (e as { status?: number })?.status,
          coolDownSeconds: DEFAULT_COOLDOWN_SECONDS,
        });
        continue;
      }

      this.cursor = (i + 1) % n;
      this.health[i]!.hint = tokenHint(source.label, token);
      return this.lease(i, token);
    }

    throw this.exhausted(exclude);
  }

  private lease(i: number, token: string): TokenLease {
    let released = false;
    const label = this.sources[i]!.label;
    return {
      token,
      label,
      release: (outcome: TokenOutcome) => {
        if (released) return;
        released = true;
        this.record(i, outcome);
      },
    };
  }

  /** Applies a call's outcome to the source's health. */
  private record(i: number, outcome: TokenOutcome): void {
    const h = this.health[i]!;
    const source = this.sources[i]!;
    const now = this.clock();

    if (outcome.ok) {
      if (Number.isFinite(outcome.remaining)) h.remaining = outcome.remaining;
      const reset = Date.parse(outcome.resetAt);
      if (Number.isFinite(reset)) h.resetAt = reset;
      if (outcome.limit !== undefined && Number.isFinite(outcome.limit)) h.limit = outcome.limit;
      h.coolDownUntil = 0;
      h.authFailures = 0;
      return;
    }

    if (outcome.rate) {
      if (Number.isFinite(outcome.rate.remaining)) h.remaining = outcome.rate.remaining;
      const reset = Date.parse(outcome.rate.resetAt);
      if (Number.isFinite(reset)) h.resetAt = reset;
    }

    switch (outcome.reason) {
      case 'unauthorized': {
        h.authFailures += 1;
        if (source.invalidate && h.authFailures < 2) {
          // App source: the installation token may have been revoked; re-mint next time.
          source.invalidate();
          this.log('warn', 'token_unauthorized_reminting', { source: h.hint });
        } else {
          if (!h.disabled) this.log('error', 'token_disabled', { source: h.hint, status: 401 });
          h.disabled = true;
        }
        return;
      }
      case 'rate-limited': {
        const seconds = outcome.retryAfterSeconds ?? DEFAULT_COOLDOWN_SECONDS;
        h.coolDownUntil = now + Math.max(0, seconds) * 1_000;
        this.log('warn', 'token_cooldown', {
          source: h.hint,
          status: outcome.status,
          coolDownSeconds: seconds,
        });
        return;
      }
      case 'timeout':
      case 'upstream':
        return;
    }
  }

  /** Clears `remaining` once its reset time has passed (the bucket refilled). */
  private refresh(i: number, now: number): Health {
    const h = this.health[i]!;
    if (h.resetAt !== null && now >= h.resetAt) {
      h.remaining = null;
      h.resetAt = null;
    }
    return h;
  }

  private isHealthy(i: number, now: number): boolean {
    const h = this.refresh(i, now);
    if (h.disabled) return false;
    if (now < h.coolDownUntil) return false;
    if (h.remaining !== null && h.remaining < MIN_REMAINING) return false;
    return true;
  }

  /** `RATE_LIMITED` with `retryAfter` = earliest time any (non-excluded) source recovers. */
  private exhausted(exclude: ReadonlySet<string>): WrappedError {
    const now = this.clock();
    let earliest = Infinity;
    this.sources.forEach((s, i) => {
      if (exclude.has(s.label)) return;
      const h = this.refresh(i, now);
      if (h.disabled) return;
      let at = Math.max(now, h.coolDownUntil);
      if (h.remaining !== null && h.remaining < MIN_REMAINING && h.resetAt !== null) {
        at = Math.max(at, h.resetAt);
      }
      earliest = Math.min(earliest, at);
    });
    const retryAfter = Number.isFinite(earliest)
      ? (earliest - now) / 1_000
      : ALL_DISABLED_RETRY_AFTER_SECONDS;
    this.log('warn', 'token_pool_exhausted', {
      sources: this.sources.length,
      excluded: exclude.size,
      retryAfter: Math.ceil(retryAfter),
    });
    return new WrappedError('RATE_LIMITED', {
      message: 'all GitHub tokens are rate limited or unavailable',
      retryAfter,
    });
  }
}

// ── Env wiring ──────────────────────────────────────────────────────────

export interface GitHubTokenEnv {
  GITHUB_TOKENS?: string | undefined;
  GITHUB_APP_CLIENT_ID?: string | undefined;
  GITHUB_APP_INSTALLATION_ID?: string | undefined;
  GITHUB_APP_PRIVATE_KEY_BASE64?: string | undefined;
}

/** `GITHUB_TOKENS`: comma separated, trimmed, empty entries dropped, deduped (order kept). */
export function parseTokenList(raw: string | undefined): string[] {
  if (!raw) return [];
  return [
    ...new Set(
      raw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}

export interface TokenSourcesFromEnvOptions {
  fetch?: typeof fetch;
  log?: GitHubLogger;
}

/**
 * One `pat#N` source per `GITHUB_TOKENS` entry, plus `app` when all three
 * `GITHUB_APP_*` variables are set. With the App variables absent the pool runs on
 * PATs only. A partial or invalid App config is logged and skipped, never fatal.
 */
export function createTokenSourcesFromEnv(
  env: GitHubTokenEnv = process.env as GitHubTokenEnv,
  options: TokenSourcesFromEnvOptions = {},
): TokenSource[] {
  const log = options.log ?? consoleLogger;
  const sources: TokenSource[] = parseTokenList(env.GITHUB_TOKENS).map(
    (token, i) => new StaticTokenSource(`pat#${i + 1}`, token),
  );

  const clientId = env.GITHUB_APP_CLIENT_ID?.trim();
  const installationId = env.GITHUB_APP_INSTALLATION_ID?.trim();
  const keyBase64 = env.GITHUB_APP_PRIVATE_KEY_BASE64?.trim();
  const appVars = [clientId, installationId, keyBase64].filter(Boolean).length;

  if (appVars === 3) {
    try {
      sources.push(
        new GitHubAppTokenSource({
          clientId: clientId!,
          installationId: installationId!,
          privateKey: decodePrivateKeyBase64(keyBase64!),
          ...(options.fetch ? { fetch: options.fetch } : {}),
        }),
      );
    } catch (e) {
      log('error', 'github_app_config_invalid', { error: (e as Error).message });
    }
  } else if (appVars > 0) {
    log('warn', 'github_app_config_incomplete', {
      missing: [
        !clientId && 'GITHUB_APP_CLIENT_ID',
        !installationId && 'GITHUB_APP_INSTALLATION_ID',
        !keyBase64 && 'GITHUB_APP_PRIVATE_KEY_BASE64',
      ].filter(Boolean),
    });
  }
  return sources;
}

/** Builds a pool from env. Throws a config `Error` when there are no sources at all. */
export function createPoolTokenProviderFromEnv(
  env: GitHubTokenEnv = process.env as GitHubTokenEnv,
  options: TokenSourcesFromEnvOptions & PoolTokenProviderOptions = {},
): PoolTokenProvider {
  const sources = createTokenSourcesFromEnv(env, options);
  if (sources.length === 0) {
    throw new Error(
      'GITHUB_DATA_MODE=live needs GITHUB_TOKENS and/or the GITHUB_APP_* variables (see .env.example)',
    );
  }
  return new PoolTokenProvider(sources, options);
}

let shared: PoolTokenProvider | null = null;

/**
 * The process-wide pool built from `process.env` (health must survive across requests
 * on a warm instance, so callers share this one).
 */
export function getPoolTokenProvider(): PoolTokenProvider {
  shared ??= createPoolTokenProviderFromEnv();
  return shared;
}
