/**
 * Guardrails over every rendered string: all variants of all slots for every fixture ×
 * tone, all captions, all archetype copy and all UI strings.
 * - no `BANNED_TERMS` (profanity, insults, identity, appearance, employer);
 * - no 4-digit year that didn't come from `{year}` substitution.
 */
import { describe, expect, it } from 'vitest';

import {
  ARCHETYPES,
  BANNED_TERMS,
  buildCaption,
  enumerateCopy,
  findBannedTerm,
  UI,
  whyThisBadge,
} from '@/core/copy';
import { ARCHETYPE_IDS, type Tone } from '@/core/types';

import { adversarial, clone, fixtureCases, optsFor } from './helpers';

const TONES: Tone[] = ['clean', 'roast'];
const YEAR_LIKE = /(?<!\d)(19|20)\d{2}(?!\d)/;

interface Rendered {
  where: string;
  text: string;
  year: number;
}

function renderedStrings(): Rendered[] {
  const out: Rendered[] = [];
  for (const c of fixtureCases()) {
    const variants = [c.stats];
    // Also every archetype's blurbs/explainer with this user's numbers.
    for (const id of ARCHETYPE_IDS) {
      const s = clone(c.stats);
      s.archetype.id = id;
      variants.push(s);
    }
    for (const s of variants) {
      for (const tone of TONES) {
        for (const r of enumerateCopy(s, tone, optsFor(s))) {
          out.push({
            where: `${c.login}/${c.when}/${tone}/${r.key}#${r.index}`,
            text: r.text,
            year: s.year,
          });
        }
        out.push({
          where: `${c.login}/${tone}/caption`,
          text: buildCaption({ ...optsFor(s), stats: s, tone }),
          year: s.year,
        });
      }
      out.push({ where: `${c.login}/why/${s.archetype.id}`, text: whyThisBadge(s), year: s.year });
    }
  }
  const year = fixtureCases()[0]!.stats.year;
  for (const [id, a] of Object.entries(ARCHETYPES)) {
    for (const text of [a.name, ...a.blurbs.clean, ...a.blurbs.roast])
      out.push({ where: `archetype/${id}`, text, year });
  }
  for (const [where, text] of uiStrings(UI, 'UI', year)) out.push({ where, text, year });
  return out;
}

/** Walks the UI tree; functions are called with sample arguments. */
function uiStrings(node: unknown, path: string, year: number): [string, string][] {
  if (typeof node === 'string') return [[path, node]];
  if (typeof node === 'function') {
    const samples = [year, 'octocat', 'GitReel'];
    const fn = node as (...a: unknown[]) => unknown;
    return uiStrings(fn(...samples.slice(0, fn.length)), path, year);
  }
  if (Array.isArray(node)) return node.flatMap((v, i) => uiStrings(v, `${path}[${i}]`, year));
  if (node && typeof node === 'object') {
    return Object.entries(node).flatMap(([k, v]) => uiStrings(v, `${path}.${k}`, year));
  }
  return [];
}

const rendered = renderedStrings();

describe('BANNED_TERMS', () => {
  it('has every guardrail group', () => {
    expect(Object.keys(BANNED_TERMS).sort()).toEqual([
      'appearance',
      'employer',
      'identity',
      'insult',
      'profanity',
    ]);
  });

  it('matches whole words case-insensitively', () => {
    expect(findBannedTerm('Well, DAMN.')).toBe('damn');
    expect(findBannedTerm('ask your boss')).toBe('boss');
    expect(findBannedTerm('hello, class of passage')).toBeNull();
    expect(findBannedTerm('A 12-day streak')).toBeNull();
  });

  it(`no rendered string contains a banned term (${rendered.length} strings)`, () => {
    expect(rendered.length).toBeGreaterThan(5_000);
    const hits = rendered
      .map((r) => ({ ...r, term: findBannedTerm(r.text) }))
      .filter((r) => r.term !== null)
      .map((r) => `${r.where}: "${r.term}" in ${r.text}`);
    expect(hits).toEqual([]);
  });

  it('also holds for worst-case inputs', () => {
    const base = fixtureCases().find((c) => c.login === 'fixture-stress')!.stats;
    const s = adversarial(base);
    for (const tone of TONES) {
      for (const r of enumerateCopy(s, tone, optsFor(s)))
        expect(findBannedTerm(r.text), r.key).toBeNull();
    }
  });
});

describe('year literals', () => {
  it('every 4-digit year in rendered copy comes from {year}', () => {
    const hits = rendered
      .map((r) => ({ ...r, rest: r.text.split(String(r.year)).join('{year}') }))
      .filter((r) => YEAR_LIKE.test(r.rest))
      .map((r) => `${r.where}: ${r.text}`);
    expect(hits).toEqual([]);
  });

  it('a different {year} only changes the year', () => {
    const c = fixtureCases().find((x) => x.login === 'fixture-heavy' && x.when === 'mid')!;
    const a = enumerateCopy(c.stats, 'roast', optsFor(c.stats));
    const b = enumerateCopy(c.stats, 'roast', optsFor(c.stats, { year: c.stats.year + 7 }));
    expect(b.map((r) => r.text.split(String(c.stats.year + 7)).join('{year}'))).toEqual(
      a.map((r) => r.text.split(String(c.stats.year)).join('{year}')),
    );
  });
});
