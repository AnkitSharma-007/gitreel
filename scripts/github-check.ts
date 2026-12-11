/**
 * `pnpm github:check [public-login]`: checks every configured GitHub token source
 * (plan §1.5, Appendix A.5). It is one of the only two commands allowed to call the
 * live GitHub API (AGENTS.md).
 *
 * 1. For each source (`pat#1`, …, `app`): runs `query { rateLimit { limit remaining resetAt } }`
 *    and prints the label, `limit`, `remaining` and `resetAt`.
 * 2. With a login argument: runs the full Wrapped query once through the pool and
 *    prints `rateLimit.cost`.
 *
 * Reads `.env.local` (if present) and the process env. **Never prints tokens or key
 * material**: every console line also goes through a redactor for known secrets.
 *
 * Exit code: 0 when every source answered, 1 otherwise.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

import { TARGET_YEAR } from '../src/config/app';
import { isWrappedError } from '../src/core/errors';
import { isUserOwner } from '../src/core/raw';
import { isValidLogin } from '../src/core/username';
import type { TokenSource } from '../src/server/contracts';
import { postGraphQL, rateFromHeaders } from '../src/server/github/client';
import { LiveGitHubSource } from '../src/server/github/live-source';
import { RATE_LIMIT_QUERY } from '../src/server/github/query';
import {
  createTokenSourcesFromEnv,
  PoolTokenProvider,
  type GitHubTokenEnv,
} from '../src/server/github/token-provider';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Loads `.env.local` into `process.env` (existing variables win). Silent when absent. */
export function loadLocalEnv(root: string = ROOT): void {
  const file = join(root, '.env.local');
  if (existsSync(file)) process.loadEnvFile(file);
}

const MIN_SECRET_LENGTH = 8;

/**
 * Wraps `console.log/info/warn/error` so any registered secret is replaced by
 * `[redacted]` before it is written. Returns `register(secret)` and `restore()`.
 */
export function installRedaction(
  target: Pick<Console, 'log' | 'info' | 'warn' | 'error'> = console,
): {
  register: (secret: string | undefined) => void;
  redact: (text: string) => string;
  restore: () => void;
} {
  const secrets = new Set<string>();
  const redact = (text: string): string => {
    let out = text;
    for (const s of secrets) out = out.split(s).join('[redacted]');
    return out;
  };
  const methods = ['log', 'info', 'warn', 'error'] as const;
  const originals = methods.map((m) => target[m]);
  methods.forEach((m, i) => {
    const original = originals[i]!;
    target[m] = (...args: unknown[]) =>
      original.apply(
        target,
        args.map((a) =>
          redact(
            typeof a === 'string'
              ? a
              : a instanceof Error
                ? String(a)
                : (JSON.stringify(a) ?? String(a)),
          ),
        ),
      );
  });
  return {
    register: (secret) => {
      const s = secret?.trim();
      if (s && s.length >= MIN_SECRET_LENGTH) secrets.add(s);
    },
    redact,
    restore: () => methods.forEach((m, i) => (target[m] = originals[i]!)),
  };
}

/** Registers every secret-bearing env value (and each pool token) with the redactor. */
export function registerEnvSecrets(
  register: (secret: string | undefined) => void,
  env: GitHubTokenEnv,
): void {
  for (const t of (env.GITHUB_TOKENS ?? '').split(',')) register(t);
  const key = env.GITHUB_APP_PRIVATE_KEY_BASE64?.replace(/\s+/g, '');
  register(key);
  if (key) {
    const pem = Buffer.from(key, 'base64').toString('utf8');
    for (const line of pem.split('\n')) if (!line.startsWith('-----')) register(line);
  }
}

interface RateLimitData {
  rateLimit: { limit: number; remaining: number; resetAt: string } | null;
}

export interface SourceCheck {
  label: string;
  ok: boolean;
  limit?: number;
  remaining?: number;
  resetAt?: string;
  error?: string;
}

/** Runs the rate-limit probe with one source. Never returns or throws the token. */
export async function checkSource(
  source: TokenSource,
  register: (secret: string) => void,
  options: { fetch?: typeof fetch; now?: Date } = {},
): Promise<SourceCheck> {
  let token: string;
  try {
    token = await source.getToken(options.now ?? new Date());
  } catch (e) {
    return { label: source.label, ok: false, error: `token unavailable: ${(e as Error).message}` };
  }
  register(token);
  const res = await postGraphQL<RateLimitData>(
    token,
    { query: RATE_LIMIT_QUERY },
    options.fetch ? { fetch: options.fetch } : {},
  );
  if (res.kind === 'ok' && res.body.data?.rateLimit) {
    const { limit, remaining, resetAt } = res.body.data.rateLimit;
    return { label: source.label, ok: true, limit, remaining, resetAt };
  }
  if (res.kind === 'ok') {
    const rate = rateFromHeaders(res.headers);
    const types = (res.body.errors ?? []).map((e) => e.type ?? 'UNKNOWN').join(', ');
    return {
      label: source.label,
      ok: false,
      error: `GraphQL errors: ${types || 'no data'}`,
      ...(rate ? { remaining: rate.remaining, resetAt: rate.resetAt } : {}),
    };
  }
  if (res.kind === 'http') {
    const hint = res.status === 401 ? ' (token invalid, expired or revoked)' : '';
    return { label: source.label, ok: false, error: `HTTP ${res.status}${hint}` };
  }
  return { label: source.label, ok: false, error: res.kind };
}

export function formatChecks(rows: SourceCheck[]): string {
  const header = ['source', 'limit', 'remaining', 'resetAt', 'status'];
  const body = rows.map((r) => [
    r.label,
    r.limit === undefined ? '-' : String(r.limit),
    r.remaining === undefined ? '-' : String(r.remaining),
    r.resetAt ?? '-',
    r.ok ? 'ok' : `FAIL: ${r.error ?? 'unknown'}`,
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((row) => row[i]!.length)));
  return [header, ...body]
    .map((row) =>
      row
        .map((c, i) => c.padEnd(widths[i]!))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

async function main(): Promise<number> {
  const redaction = installRedaction();
  loadLocalEnv();
  const env = process.env as GitHubTokenEnv;
  registerEnvSecrets(redaction.register, env);

  const login = process.argv[2];
  if (login !== undefined && !isValidLogin(login)) {
    console.error(`"${login}" is not a valid GitHub login`);
    return 1;
  }

  const sources = createTokenSourcesFromEnv(env);
  if (sources.length === 0) {
    console.error(
      'No token sources configured. Set GITHUB_TOKENS and/or GITHUB_APP_CLIENT_ID, ' +
        'GITHUB_APP_INSTALLATION_ID and GITHUB_APP_PRIVATE_KEY_BASE64 in .env.local ' +
        '(see .env.example).',
    );
    return 1;
  }

  console.log(`Checking ${sources.length} token source(s)…\n`);
  const rows: SourceCheck[] = [];
  for (const source of sources) rows.push(await checkSource(source, redaction.register));
  console.log(formatChecks(rows));

  const okRows = rows.filter((r) => r.ok);
  const resets = new Set(okRows.map((r) => `${r.resetAt}|${r.remaining}`));
  if (okRows.length > 1 && resets.size < okRows.length) {
    console.warn(
      '\nWarning: some sources report the same remaining/resetAt. They may share one ' +
        'identity (one rate-limit bucket); see plan §1.5.',
    );
  }

  if (login !== undefined) {
    console.log(`\nRunning the full Wrapped query (${TARGET_YEAR}) for "${login}"…`);
    const pool = new PoolTokenProvider(sources);
    try {
      const raw = await new LiveGitHubSource().fetchRaw(login, TARGET_YEAR, pool, {
        now: new Date(),
      });
      const owner = raw.owner;
      const repos = isUserOwner(owner)
        ? owner.contributionsCollection.commitContributionsByRepository.length
        : 0;
      console.log(
        `owner: ${owner?.__typename ?? 'null'} · repositories: ${repos} · ` +
          `mergedPRs: ${raw.mergedPRs.issueCount}`,
      );
      console.log(
        `rateLimit.cost = ${raw.rateLimit?.cost ?? '?'} · remaining = ${raw.rateLimit?.remaining ?? '?'}`,
      );
    } catch (e) {
      console.error(
        isWrappedError(e)
          ? `Wrapped query failed: ${e.code}${e.retryAfter !== undefined ? ` (retry after ${e.retryAfter}s)` : ''}: ${e.message}`
          : `Wrapped query failed: ${(e as Error).message}`,
      );
      return 1;
    }
  }

  return okRows.length === rows.length ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(`github:check crashed: ${(e as Error)?.message ?? 'unknown error'}`);
      process.exit(1);
    },
  );
}
