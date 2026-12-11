import { describe, expect, it } from 'vitest';

import { WrappedError } from '@/core/errors';
import {
  buildVariables,
  DEFAULT_MAX_REPOS,
  RETRY_MAX_REPOS,
  WRAPPED_QUERY,
} from '@/server/github/query';

import { NOW, YEAR } from './helpers';

describe('WRAPPED_QUERY', () => {
  it('declares the §3.1 variables, with $maxRepos defaulting to 50', () => {
    expect(WRAPPED_QUERY.startsWith('query Wrapped(')).toBe(true);
    for (const v of [
      '$login: String!',
      '$from: DateTime!',
      '$to: DateTime!',
      '$mergedQuery: String!',
      '$maxRepos: Int = 50',
    ]) {
      expect(WRAPPED_QUERY).toContain(v);
    }
  });

  it('selects every field compute needs', () => {
    for (const field of [
      'rateLimit {',
      'owner: repositoryOwner(login: $login)',
      '__typename',
      '... on User',
      'databaseId',
      'avatarUrl(size: 400)',
      'createdAt',
      'contributionsCollection(from: $from, to: $to)',
      'hasAnyRestrictedContributions',
      'restrictedContributionsCount',
      'totalPullRequestReviewContributions',
      'totalRepositoriesWithContributedCommits',
      'contributionCalendar',
      'contributionDays',
      'weekday',
      'commitContributionsByRepository(maxRepositories: $maxRepos)',
      'isPrivate',
      'isFork',
      'stargazerCount',
      'primaryLanguage',
      'languages(first: 10, orderBy: { field: SIZE, direction: DESC })',
      'pullRequestReviewContributionsByRepository(maxRepositories: 25)',
      'mergedPRs: search(query: $mergedQuery, type: ISSUE, first: 1)',
      'issueCount',
    ]) {
      expect(WRAPPED_QUERY).toContain(field);
    }
  });

  it('never interpolates user input: the document is a constant with no search string', () => {
    expect(WRAPPED_QUERY).not.toMatch(/author:|is:pr|\$\{/);
  });

  it('has balanced braces', () => {
    const open = WRAPPED_QUERY.split('{').length;
    const close = WRAPPED_QUERY.split('}').length;
    expect(open).toBe(close);
  });
});

describe('buildVariables', () => {
  it('derives the window and merged-PR search from the year config', () => {
    const v = buildVariables('Octo-Cat', NOW);
    expect(v).toEqual({
      login: 'Octo-Cat',
      from: `${YEAR}-01-01T00:00:00Z`,
      to: `${YEAR}-06-15T12:00:00Z`,
      mergedQuery: `author:Octo-Cat is:pr is:merged merged:${YEAR}-01-01..${YEAR}-12-31`,
      maxRepos: DEFAULT_MAX_REPOS,
    });
    expect(DEFAULT_MAX_REPOS).toBe(50);
    expect(RETRY_MAX_REPOS).toBe(25);
  });

  it('clamps `to` at year end once the year is over, and truncates to seconds', () => {
    const after = buildVariables('octocat', new Date(Date.UTC(YEAR + 1, 2, 1)));
    expect(after.to).toBe(`${YEAR}-12-31T23:59:59Z`);
    const ms = buildVariables('octocat', new Date(Date.UTC(YEAR, 3, 2, 3, 4, 5, 678)));
    expect(ms.to).toBe(`${YEAR}-04-02T03:04:05Z`);
  });

  it('supports another year and a reduced maxRepos', () => {
    const v = buildVariables('octocat', new Date(Date.UTC(2028, 1, 29, 0, 0, 0)), {
      year: 2028,
      maxRepos: RETRY_MAX_REPOS,
    });
    expect(v.from).toBe('2028-01-01T00:00:00Z');
    expect(v.to).toBe('2028-02-29T00:00:00Z');
    expect(v.mergedQuery).toBe('author:octocat is:pr is:merged merged:2028-01-01..2028-12-31');
    expect(v.maxRepos).toBe(25);
  });

  it('rejects anything that is not a valid login (no search-qualifier injection)', () => {
    for (const bad of ['', 'octo cat', 'a is:public', 'x/y', '-x', 'a'.repeat(40), 'octo"cat']) {
      expect(() => buildVariables(bad, NOW)).toThrow(WrappedError);
    }
    try {
      buildVariables('a b', NOW);
    } catch (e) {
      expect((e as WrappedError).code).toBe('INVALID_USERNAME');
    }
  });
});
