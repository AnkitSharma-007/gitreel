/**
 * The Wrapped GraphQL document and its variables (plan §3.1).
 *
 * Everything user-controlled travels as a GraphQL **variable**: the login is
 * regex-validated first, and the merged-PR search string is passed as `$mergedQuery`,
 * never interpolated into the document.
 */
import 'server-only';
import { TARGET_YEAR } from '@/config/app';
import { withYear, type YearHelpers } from '@/config/year';
import { assertValidLogin } from '@/core/username';

export const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql';

/** `maxRepositories` for `commitContributionsByRepository` on the first attempt. */
export const DEFAULT_MAX_REPOS = 50;
/** Reduced `maxRepositories` for the retry after a 5xx / timeout (plan §1.2 step 6). */
export const RETRY_MAX_REPOS = 25;

export const WRAPPED_QUERY = /* GraphQL */ `
query Wrapped(
  $login: String!
  $from: DateTime!
  $to: DateTime!
  $mergedQuery: String!
  $maxRepos: Int = 50
) {
  rateLimit {
    cost
    remaining
    resetAt
  }

  owner: repositoryOwner(login: $login) {
    __typename
    login
    ... on User {
      databaseId
      name
      avatarUrl(size: 400)
      url
      createdAt
      contributionsCollection(from: $from, to: $to) {
        startedAt
        endedAt
        hasAnyContributions
        hasAnyRestrictedContributions
        restrictedContributionsCount
        totalCommitContributions
        totalIssueContributions
        totalPullRequestContributions
        totalPullRequestReviewContributions
        totalRepositoryContributions
        totalRepositoriesWithContributedCommits
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              weekday
              contributionCount
            }
          }
        }
        commitContributionsByRepository(maxRepositories: $maxRepos) {
          contributions {
            totalCount
          }
          repository {
            nameWithOwner
            url
            isPrivate
            isFork
            stargazerCount
            primaryLanguage {
              name
              color
            }
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              totalSize
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
          }
        }
        pullRequestReviewContributionsByRepository(maxRepositories: 25) {
          contributions {
            totalCount
          }
          repository {
            nameWithOwner
          }
        }
      }
    }
  }

  mergedPRs: search(query: $mergedQuery, type: ISSUE, first: 1) {
    issueCount
  }
}
`.trim();

/** Cheap probe used by `pnpm github:check` (costs 0–1 points). */
export const RATE_LIMIT_QUERY = 'query RateLimit { rateLimit { limit remaining resetAt } }';

export interface WrappedVariables {
  login: string;
  /** `Y-01-01T00:00:00Z` */
  from: string;
  /** `min(now, Y-12-31T23:59:59Z)` */
  to: string;
  /** `author:{login} is:pr is:merged merged:Y-01-01..Y-12-31` */
  mergedQuery: string;
  maxRepos: number;
}

export interface BuildVariablesOptions {
  /** Edition year. Defaults to `TARGET_YEAR`. */
  year?: number;
  /** Defaults to `DEFAULT_MAX_REPOS`. */
  maxRepos?: number;
}

const helpersByYear = new Map<number, YearHelpers>();

function helpersFor(year: number): YearHelpers {
  let h = helpersByYear.get(year);
  if (!h) {
    h = withYear(year);
    helpersByYear.set(year, h);
  }
  return h;
}

/**
 * Variables for `WRAPPED_QUERY`. The window comes from `src/config/year.ts`
 * (`queryWindow(now)`). Throws `WrappedError('INVALID_USERNAME')` for an invalid login,
 * so nothing unvalidated ever reaches the search string.
 */
export function buildVariables(
  login: string,
  now: Date,
  options: BuildVariablesOptions = {},
): WrappedVariables {
  const valid = assertValidLogin(login);
  const helpers = helpersFor(options.year ?? TARGET_YEAR);
  const { from, to } = helpers.queryWindow(now);
  const bounds = helpers.yearBounds();
  const firstDay = bounds.from.slice(0, 10);
  const lastDay = bounds.to.slice(0, 10);
  return {
    login: valid,
    from,
    to,
    mergedQuery: `author:${valid} is:pr is:merged merged:${firstDay}..${lastDay}`,
    maxRepos: options.maxRepos ?? DEFAULT_MAX_REPOS,
  };
}
