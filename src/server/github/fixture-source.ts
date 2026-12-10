/**
 * `FixtureSource`: serves raw GraphQL responses from `fixtures/github/{login}.json`
 * with zero network and zero quota (plan §8.3). Used when `GITHUB_DATA_MODE=fixtures`.
 *
 * Special logins simulate upstream failures:
 * - `fixture-ratelimited`: rejects with `RATE_LIMITED`, `retryAfter` 900 s;
 * - `fixture-timeout`: waits for the timeout (default `GITHUB_TIMEOUT_MS`, 8 s), then
 *   rejects with `UPSTREAM_TIMEOUT`. The simulated upstream delay is 9 s, so with a
 *   timeout above that it resolves (with the `fixture-flaky` data) instead;
 * - `fixture-flaky`: odd-numbered calls (1st, 3rd, …) per instance reject with
 *   `UPSTREAM_ERROR` (a simulated 502), even-numbered calls succeed.
 *
 * Every other `fixture-*` login maps to its file; a missing file, or a login without
 * the `fixture-` prefix, is `NOT_FOUND`. `owner: null` and organization fixtures map
 * to `NOT_FOUND` / `IS_ORGANIZATION` like the live source.
 *
 * Delays go through the injectable `sleep`, so tests run instantly.
 */
import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GITHUB_TIMEOUT_MS } from '@/config/app';
import { WrappedError } from '@/core/errors';
import type { RawGraphQLEnvelope, RawWrappedResponse } from '@/core/raw';
import { isValidLogin, normalizeLogin } from '@/core/username';
import type { FetchRawOptions, TokenProvider, WrappedDataSource } from '../contracts';

export const FIXTURE_PREFIX = 'fixture-';
export const SIMULATED_RATE_LIMIT_RETRY_AFTER = 900;
export const SIMULATED_UPSTREAM_DELAY_MS = 9_000;
/** The file `fixture-timeout` resolves with when the timeout exceeds the delay. */
const TIMEOUT_FALLBACK_FIXTURE = 'fixture-flaky';

export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface FixtureSourceOptions {
  /** Directory of fixture files. Default `<cwd>/fixtures/github`. */
  dir?: string;
  /** Simulated upstream timeout. Default `GITHUB_TIMEOUT_MS`. */
  timeoutMs?: number;
  /** Injected delay (tests pass an instant or fake-timer version). */
  sleep?: Sleep;
  /** Injected file reader (tests). */
  readText?: (path: string) => Promise<string>;
}

export const realSleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

export class FixtureSource implements WrappedDataSource {
  readonly kind = 'fixtures' as const;

  private readonly dir: string;
  private readonly timeoutMs: number;
  private readonly sleep: Sleep;
  private readonly readText: (path: string) => Promise<string>;
  private readonly cache = new Map<string, Promise<RawGraphQLEnvelope>>();
  private flakyCalls = 0;

  constructor(options: FixtureSourceOptions = {}) {
    this.dir = options.dir ?? join(process.cwd(), 'fixtures', 'github');
    this.timeoutMs = options.timeoutMs ?? GITHUB_TIMEOUT_MS;
    this.sleep = options.sleep ?? realSleep;
    this.readText = options.readText ?? ((p) => readFile(p, 'utf8'));
  }

  async fetchRaw(
    login: string,
    year: number,
    _tokens: TokenProvider,
    options: FetchRawOptions = {},
  ): Promise<RawWrappedResponse> {
    if (!isValidLogin(login)) throw new WrappedError('NOT_FOUND');
    const key = normalizeLogin(login);
    if (!key.startsWith(FIXTURE_PREFIX)) throw new WrappedError('NOT_FOUND');

    switch (key) {
      case 'fixture-ratelimited':
        throw new WrappedError('RATE_LIMITED', {
          message: 'simulated: all tokens exhausted',
          retryAfter: SIMULATED_RATE_LIMIT_RETRY_AFTER,
        });
      case 'fixture-timeout': {
        const wait = Math.min(SIMULATED_UPSTREAM_DELAY_MS, this.timeoutMs);
        await this.sleep(wait, options.signal);
        if (SIMULATED_UPSTREAM_DELAY_MS > this.timeoutMs) {
          throw new WrappedError('UPSTREAM_TIMEOUT', { message: 'simulated: 9 s upstream delay' });
        }
        return this.load(TIMEOUT_FALLBACK_FIXTURE, year);
      }
      case 'fixture-flaky':
        this.flakyCalls += 1;
        if (this.flakyCalls % 2 === 1) {
          throw new WrappedError('UPSTREAM_ERROR', { message: 'simulated: GitHub 502' });
        }
        return this.load(key, year);
      default:
        return this.load(key, year);
    }
  }

  private async load(key: string, year: number): Promise<RawWrappedResponse> {
    let pending = this.cache.get(key);
    if (!pending) {
      pending = this.readEnvelope(key);
      this.cache.set(key, pending);
      pending.catch(() => this.cache.delete(key));
    }
    const envelope = await pending;

    const data = envelope.data;
    if (!data) throw new WrappedError('UPSTREAM_ERROR', { message: 'fixture has GraphQL errors' });
    if (data.owner == null) throw new WrappedError('NOT_FOUND');
    if (data.owner.__typename !== 'User') throw new WrappedError('IS_ORGANIZATION');

    const fixtureYear = Number(data.owner.contributionsCollection.startedAt.slice(0, 4));
    if (fixtureYear !== year) {
      throw new Error(
        `Fixture ${key} was generated for ${fixtureYear}, not ${year}. ` +
          `Run \`pnpm fixtures:gen --year ${year}\`.`,
      );
    }
    return data;
  }

  private async readEnvelope(key: string): Promise<RawGraphQLEnvelope> {
    let text: string;
    try {
      text = await this.readText(join(this.dir, `${key}.json`));
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') throw new WrappedError('NOT_FOUND');
      throw e;
    }
    return JSON.parse(text) as RawGraphQLEnvelope;
  }
}
