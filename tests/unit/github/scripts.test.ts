import { afterAll, describe, expect, it } from 'vitest';

import type { RawGraphQLEnvelope, RawUserOwner } from '@/core/raw';

import { anonymizeEnvelope } from '../../../scripts/capture-fixture';
import { checkSource, formatChecks, installRedaction } from '../../../scripts/github-check';

import {
  emptyResponse,
  jsonResponse,
  loadFixture,
  mockFetch,
  staticSource,
  TOKENS,
  YEAR,
} from './helpers';

/** fixture-heavy, dressed up as a "real" capture with identifying names. */
function realisticCapture(): RawGraphQLEnvelope {
  const env = structuredClone(loadFixture('fixture-heavy'));
  const owner = env.data!.owner as RawUserOwner;
  owner.login = 'Jane-Realperson';
  owner.name = 'Jane Realperson';
  owner.databaseId = 31337;
  owner.avatarUrl = 'https://avatars.githubusercontent.com/u/31337?v=4';
  owner.url = 'https://github.com/Jane-Realperson';
  owner.createdAt = `${YEAR - 5}-03-04T05:06:07Z`;
  const cc = owner.contributionsCollection;
  cc.commitContributionsByRepository.forEach((r, i) => {
    const nwo = i % 2 === 0 ? `jane-realperson/secret-project-${i}` : `acme-corp/widget-${i}`;
    r.repository.nameWithOwner = nwo;
    r.repository.url = `https://github.com/${nwo}`;
  });
  cc.pullRequestReviewContributionsByRepository.forEach((r, i) => {
    r.repository.nameWithOwner = `acme-corp/widget-${i * 2 + 1}`;
  });
  (env as { errors?: unknown[] }).errors = [{ message: 'partial', path: ['x'] }];
  return env;
}

describe('fixtures:capture anonymization', () => {
  const original = realisticCapture();
  const anon = anonymizeEnvelope(original, { index: 3, salt: 'test-salt' });
  const text = JSON.stringify(anon);

  it('leaves no identifying string behind', () => {
    for (const needle of [
      'jane',
      'Jane',
      'Realperson',
      'acme',
      'secret-project',
      'widget',
      '31337',
      'githubusercontent',
    ]) {
      expect(text).not.toContain(needle);
    }
    expect(anon.errors).toBeUndefined();
  });
});

describe('github:check helpers', () => {
  const printed: string[] = [];
  const fakeConsole = {
    log: (...a: unknown[]) => printed.push(a.join(' ')),
    info: (...a: unknown[]) => printed.push(a.join(' ')),
    warn: (...a: unknown[]) => printed.push(a.join(' ')),
    error: (...a: unknown[]) => printed.push(a.join(' ')),
  };

  it('installRedaction scrubs registered secrets from every console method', () => {
    const r = installRedaction(fakeConsole);
    r.register(TOKENS[0]);
    r.register('short'); // too short to register
    r.register(undefined);
    fakeConsole.log(`token=${TOKENS[0]}`);
    fakeConsole.error(new Error(`failed with ${TOKENS[0]}`));
    fakeConsole.warn({ nested: TOKENS[0] });
    fakeConsole.info('short is fine');
    r.restore();
    fakeConsole.log('after restore');
    expect(printed.slice(0, 4)).toEqual([
      'token=[redacted]',
      'Error: failed with [redacted]',
      '{"nested":"[redacted]"}',
      'short is fine',
    ]);
  });

  it('checkSource reports limit/remaining/resetAt and never the token', async () => {
    const reset = new Date(Date.UTC(2030, 0, 1, 13)).toISOString();
    const ok = mockFetch(() =>
      jsonResponse({ data: { rateLimit: { limit: 5000, remaining: 4987, resetAt: reset } } }),
    );
    const seen: string[] = [];
    const row = await checkSource(staticSource('pat#1', TOKENS[0]), (s) => seen.push(s), {
      fetch: ok.fetch,
    });
    expect(row).toEqual({ label: 'pat#1', ok: true, limit: 5000, remaining: 4987, resetAt: reset });
    expect(seen).toEqual([TOKENS[0]]);
    expect(ok.calls[0]!.body!.query).toContain('rateLimit { limit remaining resetAt }');

    const unauthorized = mockFetch(() => emptyResponse(401));
    const bad = await checkSource(staticSource('pat#2', TOKENS[1]), () => {}, {
      fetch: unauthorized.fetch,
    });
    expect(bad).toMatchObject({ label: 'pat#2', ok: false });
    expect(bad.error).toMatch(/HTTP 401/);

    const broken = await checkSource(
      {
        label: 'app',
        getToken: () => Promise.reject(new Error('installation token request failed (HTTP 404)')),
      },
      () => {},
    );
    expect(broken.error).toBe('token unavailable: installation token request failed (HTTP 404)');

    const gqlErr = mockFetch(() =>
      jsonResponse({ data: null, errors: [{ type: 'RATE_LIMITED', message: 'x' }] }),
    );
    const limited = await checkSource(staticSource('pat#3', TOKENS[2]), () => {}, {
      fetch: gqlErr.fetch,
    });
    expect(limited.error).toBe('GraphQL errors: RATE_LIMITED');

    const table = formatChecks([row, bad, broken]);
    expect(table.split('\n')[0]).toMatch(/^source\s+limit\s+remaining\s+resetAt\s+status$/);
    expect(table).toContain('pat#1');
    expect(table).toContain('4987');
    expect(table).toContain('FAIL: HTTP 401');
    for (const t of TOKENS) expect(table).not.toContain(t);
  });

  afterAll(() => {
    for (const t of TOKENS) expect(printed.join('\n')).not.toContain(t);
  });
});
