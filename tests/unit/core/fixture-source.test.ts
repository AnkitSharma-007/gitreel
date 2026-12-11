import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { WrappedError } from '@/core/errors';
import type { RawGraphQLEnvelope, RawUserOwner } from '@/core/raw';
import type { TokenProvider } from '@/server/contracts';
import { FixtureSource } from '@/server/github/fixture-source';

const dir = fileURLToPath(new URL('../../../fixtures/github/', import.meta.url));
const tokens: TokenProvider = {
  scope: 'public',
  acquire: () => Promise.reject(new Error('fixtures never acquire tokens')),
};
const fixtureYear = Number(
  (
    (JSON.parse(readFileSync(`${dir}fixture-heavy.json`, 'utf8')) as RawGraphQLEnvelope).data!
      .owner as RawUserOwner
  ).contributionsCollection.startedAt.slice(0, 4),
);

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'resolved';
  } catch (e) {
    return e instanceof WrappedError ? e.code : `other: ${(e as Error).message}`;
  }
}

describe('FixtureSource', () => {
  it('maps missing, unknown, invalid, org and null-owner logins', async () => {
    const src = new FixtureSource({ dir });
    expect(await codeOf(src.fetchRaw('fixture-missing', fixtureYear, tokens))).toBe('NOT_FOUND');
    expect(await codeOf(src.fetchRaw('fixture-org', fixtureYear, tokens))).toBe('IS_ORGANIZATION');
    expect(await codeOf(src.fetchRaw('fixture-nobody-here', fixtureYear, tokens))).toBe(
      'NOT_FOUND',
    );
    expect(await codeOf(src.fetchRaw('torvalds', fixtureYear, tokens))).toBe('NOT_FOUND');
    expect(await codeOf(src.fetchRaw('../../etc/passwd', fixtureYear, tokens))).toBe('NOT_FOUND');
  });
});
