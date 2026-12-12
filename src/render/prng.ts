/**
 * Seeded randomness for the renderer (CONTRIBUTING.md determinism rule): the only allowed
 * source of "random" numbers in `src/render`. Pure and worker-safe.
 */
import { fnv1a } from '@/core/copy/hash';

/** 32-bit seed of a login (case-insensitive), optionally salted per use. */
export function seedFor(login: string, salt = ''): number {
  return fnv1a(`${login.toLowerCase()}${salt ? `:${salt}` : ''}`);
}

/** Mix two 32-bit values into one (for per-scene / per-frame sub-seeds). */
export function mixSeed(a: number, b: number): number {
  let h = (a ^ Math.imul(b | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export interface Prng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Uniform in [lo, hi). */
  range(lo: number, hi: number): number;
  /** Integer in [0, n). */
  int(n: number): number;
  /** A random element (`undefined` for an empty list). */
  pick<T>(items: readonly T[]): T | undefined;
  /** Approximately normal (mean 0, sd 1), Irwin–Hall with 4 samples. */
  gauss(): number;
}

/** Mulberry32: fast, small, good enough for visuals. */
export function createPrng(seed: number): Prng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (n) => Math.floor(next() * n),
    pick: (items) => (items.length ? items[Math.floor(next() * items.length)] : undefined),
    gauss: () => (next() + next() + next() + next() - 2) * Math.sqrt(3),
  };
}

/** Stateless hash noise in [0, 1) for integer lattice coordinates. */
export function hash2(x: number, y: number, seed: number): number {
  return mixSeed(mixSeed(seed, x | 0), y | 0) / 4294967296;
}
