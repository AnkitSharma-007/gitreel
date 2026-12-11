/**
 * Single-flight for cache fills (plan §1.2 step 4).
 *
 * Two layers:
 * 1. **In-process:** `share(key, fn)` keeps one `Promise` per key in a `Map`, so
 *    concurrent callers on one warm instance share one fill.
 * 2. **Cross-instance:** `withLock(key, fn, onLocked)` takes `SET lock:{key} <id> NX PX 15000`
 *    in the shared store. The winner runs `fn` and releases the lock with a
 *    compare-and-delete (so it never deletes a lock another instance took after
 *    expiry). A loser runs `onLocked`, usually `poll()`: read the cache every 250 ms
 *    for up to 8 s, then fall through to a direct fetch.
 *
 * Store failures never block a request: if the lock can't be taken because the store
 * is down, `fn` runs unlocked; a failed release is logged and the lock simply expires.
 */
import 'server-only';
import { randomUUID } from 'node:crypto';
import type { CacheStore } from '../contracts';
import { serverLog, type Logger } from '../log';
import { lockKey } from './index';

export const LOCK_TTL_MS = 15_000;
export const POLL_INTERVAL_MS = 250;
export const POLL_TIMEOUT_MS = 8_000;

export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface SingleFlightOptions {
  lockTtlMs?: number;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  /** Injected delay between polls (tests). */
  sleep?: Sleep;
  /** Lock owner id generator (tests). Default `crypto.randomUUID`. */
  newId?: () => string;
  /** Monotonic clock in ms for the poll deadline (tests). Default `performance.now`. */
  monotonic?: () => number;
  log?: Logger;
}

const defaultSleep: Sleep = (ms, signal) =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const onAbort = () => {
      clearTimeout(t);
      resolve();
    };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

export class SingleFlight {
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly lockTtlMs: number;
  private readonly pollIntervalMs: number;
  private readonly pollTimeoutMs: number;
  private readonly sleep: Sleep;
  private readonly newId: () => string;
  private readonly monotonic: () => number;
  private readonly log: Logger;

  constructor(
    private readonly store: CacheStore,
    options: SingleFlightOptions = {},
  ) {
    this.lockTtlMs = options.lockTtlMs ?? LOCK_TTL_MS;
    this.pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
    this.pollTimeoutMs = options.pollTimeoutMs ?? POLL_TIMEOUT_MS;
    this.sleep = options.sleep ?? defaultSleep;
    this.newId = options.newId ?? randomUUID;
    this.monotonic = options.monotonic ?? (() => performance.now());
    this.log = options.log ?? serverLog;
  }

  /** Number of in-process flights currently running (tests). */
  get pending(): number {
    return this.inflight.size;
  }

  /**
   * Runs `fn` once per `key` among concurrent callers in this process. Later callers
   * get the same promise until it settles.
   */
  share<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;

    const p = (async () => {
      try {
        return await fn();
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, p);
    return p;
  }

  /**
   * Runs `fn` while holding the cross-instance lock for `key`, or `onLocked` when
   * another instance holds it.
   */
  async withLock<T>(key: string, fn: () => Promise<T>, onLocked: () => Promise<T>): Promise<T> {
    const lock = lockKey(key);
    const id = this.newId();

    let acquired: boolean;
    try {
      acquired = await this.store.setNX(lock, id, this.lockTtlMs);
    } catch (e) {
      this.log('warn', 'lock_unavailable', { key, error: e });
      return fn();
    }
    if (!acquired) return onLocked();

    try {
      return await fn();
    } finally {
      try {
        await this.store.compareAndDelete(lock, id);
      } catch (e) {
        this.log('warn', 'lock_release_failed', { key, error: e });
      }
    }
  }

  /**
   * Calls `probe` every `pollIntervalMs` until it returns a non-null value, the
   * timeout passes, or `signal` aborts. Returns `null` when it gave up.
   */
  async poll<T>(probe: () => Promise<T | null>, signal?: AbortSignal): Promise<T | null> {
    const deadline = this.monotonic() + this.pollTimeoutMs;
    while (!signal?.aborted) {
      await this.sleep(this.pollIntervalMs, signal);
      if (signal?.aborted) break;
      let found: T | null = null;
      try {
        found = await probe();
      } catch (e) {
        this.log('warn', 'lock_poll_failed', { error: e });
      }
      if (found !== null) return found;
      if (this.monotonic() >= deadline) break;
    }
    return null;
  }
}
