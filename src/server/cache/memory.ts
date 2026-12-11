/**
 * `MemoryStore`: an in-process LRU with per-key TTLs, implementing `CacheStore`.
 *
 * Used when no Redis is configured (local dev, tests, a preview without Upstash).
 * It mirrors Redis semantics closely enough for the service and single-flight:
 * - values are copied through JSON on write and on read, like a real network store,
 *   so callers can never mutate what is cached;
 * - expired keys read as missing;
 * - `setNX` / `compareAndDelete` behave like `SET NX PX` and the Lua compare-and-delete.
 *
 * The cache is per function instance, so it gives no cross-instance dedupe.
 */
import 'server-only';
import type { CacheStore } from '../contracts';

export const DEFAULT_MEMORY_MAX_ENTRIES = 1_000;

export interface MemoryStoreOptions {
  /** LRU capacity. Default 1000 (a stats entry is ~5–30 KB). */
  maxEntries?: number;
  /** Injected clock in epoch ms (tests). Default `Date.now`. */
  clock?: () => number;
}

interface Slot {
  /** JSON text of the value. */
  json: string;
  /** Epoch ms after which the key is gone. */
  expiresAt: number;
}

export class MemoryStore implements CacheStore {
  readonly kind = 'memory' as const;

  private readonly slots = new Map<string, Slot>();
  private readonly maxEntries: number;
  private readonly clock: () => number;

  constructor(options: MemoryStoreOptions = {}) {
    const max = options.maxEntries ?? DEFAULT_MEMORY_MAX_ENTRIES;
    if (!Number.isInteger(max) || max < 1) {
      throw new RangeError(`MemoryStore: maxEntries must be a positive integer, got ${max}`);
    }
    this.maxEntries = max;
    this.clock = options.clock ?? Date.now;
  }

  /** Live keys (expired ones are dropped first). For tests and debugging. */
  get size(): number {
    const now = this.clock();
    for (const [k, slot] of this.slots) if (slot.expiresAt <= now) this.slots.delete(k);
    return this.slots.size;
  }

  async get(key: string): Promise<unknown> {
    const slot = this.live(key);
    if (!slot) return null;
    // Refresh recency: re-insert at the end of the Map's order.
    this.slots.delete(key);
    this.slots.set(key, slot);
    return JSON.parse(slot.json) as unknown;
  }

  async set(key: string, value: unknown, ttlSec: number): Promise<void> {
    this.put(key, value, ttlSec * 1_000);
  }

  async setNX(key: string, value: string, ttlMs: number): Promise<boolean> {
    if (this.live(key)) return false;
    this.put(key, value, ttlMs);
    return true;
  }

  async del(key: string): Promise<void> {
    this.slots.delete(key);
  }

  async compareAndDelete(key: string, expected: string): Promise<boolean> {
    const slot = this.live(key);
    if (!slot || slot.json !== JSON.stringify(expected)) return false;
    this.slots.delete(key);
    return true;
  }

  private live(key: string): Slot | null {
    const slot = this.slots.get(key);
    if (!slot) return null;
    if (slot.expiresAt <= this.clock()) {
      this.slots.delete(key);
      return null;
    }
    return slot;
  }

  private put(key: string, value: unknown, ttlMs: number): void {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RangeError(`MemoryStore: TTL must be positive, got ${ttlMs} ms for ${key}`);
    }
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError(`MemoryStore: value for ${key} is not JSON`);

    this.slots.delete(key);
    this.slots.set(key, { json, expiresAt: this.clock() + ttlMs });
    this.evict();
  }

  /** Drops expired keys, then the least recently used ones, down to capacity. */
  private evict(): void {
    if (this.slots.size <= this.maxEntries) return;
    const now = this.clock();
    for (const [k, slot] of this.slots) if (slot.expiresAt <= now) this.slots.delete(k);
    for (const k of this.slots.keys()) {
      if (this.slots.size <= this.maxEntries) break;
      this.slots.delete(k);
    }
  }
}
