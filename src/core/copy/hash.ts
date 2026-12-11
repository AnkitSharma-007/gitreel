/**
 * Deterministic variant picking (plan §3.4): the same user always gets the same
 * copy, so story, video and OG image agree.
 */
import type { Tone } from '@/core/types';

/** 32-bit FNV-1a over UTF-16 code units (same function as `scripts/gen-fixtures.ts`). */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Seed of one scene's variants: `fnv1a(login + sceneId + tone)`. The login is
 * lowercased because GitHub logins are case-insensitive.
 */
export function variantSeed(login: string, sceneId: string, tone: Tone): number {
  return fnv1a(login.toLowerCase() + sceneId + tone);
}

/** Variant index in `[0, n)`: `seed % n`. */
export function variantIndex(seed: number, n: number): number {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`variantIndex: invalid count ${n}`);
  return seed % n;
}
