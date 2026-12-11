import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { computeWrappedStats } from '@/core/compute';
import type { RawGraphQLEnvelope, RawUserOwner } from '@/core/raw';
import { parseWrappedStats } from '@/core/schema';
import { FixtureSource } from '@/server/github/fixture-source';

import {
  anonymizeEnvelope,
  CAPTURED_PREFIX,
  nextCaptureIndex,
} from '../../../scripts/capture-fixture';
import { serializeFixture } from '../../../scripts/gen-fixtures';
import {
  checkSource,
  formatChecks,
  installRedaction,
  registerEnvSecrets,
} from '../../../scripts/github-check';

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
  const frozen = JSON.stringify(original);
  const anon = anonymizeEnvelope(original, { index: 3, salt: 'test-salt' });
  const text = JSON.stringify(anon);
  const owner = anon.data!.owner as RawUserOwner;

  it('replaces the identity', () => {
    expect(owner.login).toBe(`${CAPTURED_PREFIX}3`);
    expect(owner.url).toBe('https://github.com/fixture-captured-3');
    expect(owner.avatarUrl).toBe('https://avatars.invalid/fixture-captured-3.png');
    expect(owner.name).toMatch(/^Captured [0-9a-f]{6}$/);
    expect(owner.databaseId).toBe(800_000_003);
    expect(owner.createdAt).toBe(`${YEAR - 5}-03-04T00:00:00Z`);
  });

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

  it('hashes repos consistently and keeps every nameWithOwner under fixture-*', () => {
    const cc = owner.contributionsCollection;
    const commitNames = cc.commitContributionsByRepository.map((r) => r.repository.nameWithOwner);
    for (const r of cc.commitContributionsByRepository) {
      expect(r.repository.nameWithOwner).toMatch(/^fixture-[a-z0-9-]+\/repo-[0-9a-f]{10}$/);
      expect(r.repository.url).toBe(`https://github.com/${r.repository.nameWithOwner}`);
    }
    expect(commitNames[0]!.startsWith('fixture-captured-3/')).toBe(true); // own repo
    expect(commitNames[1]!.startsWith('fixture-owner-')).toBe(true);
    // Review list entries map to the same hashed names as the commit list.
    for (const r of cc.pullRequestReviewContributionsByRepository) {
      expect(r.repository.nameWithOwner.startsWith('fixture-')).toBe(true);
    }
    const firstReview = cc.pullRequestReviewContributionsByRepository[0]?.repository.nameWithOwner;
    if (firstReview) expect(commitNames).toContain(firstReview);
  });

  it('keeps the contribution data and does not mutate its input', () => {
    const src = original.data!.owner as RawUserOwner;
    expect(owner.contributionsCollection.contributionCalendar).toEqual(
      src.contributionsCollection.contributionCalendar,
    );
    expect(owner.contributionsCollection.totalCommitContributions).toBe(
      src.contributionsCollection.totalCommitContributions,
    );
    expect(anon.data!.mergedPRs).toEqual(original.data!.mergedPRs);
    expect(JSON.stringify(original)).toBe(frozen);
  });

  it('uses the salt: another run gives different hashes', () => {
    const other = anonymizeEnvelope(original, { index: 3, salt: 'other-salt' });
    const a =
      owner.contributionsCollection.commitContributionsByRepository[0]!.repository.nameWithOwner;
    const b = (other.data!.owner as RawUserOwner).contributionsCollection
      .commitContributionsByRepository[0]!.repository.nameWithOwner;
    expect(a).not.toBe(b);
  });

  it('round-trips through serializeFixture, FixtureSource, compute and the schema', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gitreel-capture-'));
    try {
      writeFileSync(join(dir, 'fixture-captured-3.json'), serializeFixture(anon));
      const raw = await new FixtureSource({ dir }).fetchRaw('fixture-captured-3', YEAR, {
        scope: 'public',
        acquire: () => Promise.reject(new Error('unused')),
      });
      const stats = parseWrappedStats(
        computeWrappedStats(raw, { year: YEAR, now: new Date(Date.UTC(YEAR + 1, 0, 2)) }),
      );
      expect(stats.profile.login).toBe('fixture-captured-3');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses non-user owners and passes through data: null', () => {
    expect(() => anonymizeEnvelope(loadFixture('fixture-org'), { index: 1, salt: 's' })).toThrow(
      /User/,
    );
    expect(anonymizeEnvelope({ data: null }, { index: 1, salt: 's' })).toEqual({ data: null });
  });

  it('nextCaptureIndex picks the next free number', () => {
    expect(nextCaptureIndex([])).toBe(1);
    expect(
      nextCaptureIndex([
        'fixture-heavy.json',
        'fixture-captured-1.json',
        'fixture-captured-7.json',
        'fixture-captured-x.json',
      ]),
    ).toBe(8);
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

  it('registerEnvSecrets covers PAT entries, the base64 key and its PEM lines', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    const b64 = Buffer.from(pem).toString('base64');
    const registered: string[] = [];
    registerEnvSecrets((s) => s && registered.push(s.trim()), {
      GITHUB_TOKENS: `${TOKENS[0]}, ${TOKENS[1]}`,
      GITHUB_APP_PRIVATE_KEY_BASE64: b64,
    });
    expect(registered).toContain(TOKENS[0]);
    expect(registered).toContain(TOKENS[1]);
    expect(registered).toContain(b64);
    expect(registered).toContain(pem.split('\n')[1]);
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
