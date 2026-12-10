/**
 * Raw GitHub GraphQL response of the Wrapped query (plan §3.1).
 *
 * `RawWrappedResponse` is the `data` object of the response. `RawGraphQLEnvelope` is
 * the full HTTP body (`{ data, errors? }`); fixture files in `fixtures/github/` store
 * that envelope verbatim so parsing runs exactly as in production.
 *
 * Nullability follows the GitHub schema where it matters for compute: nullable scalars
 * (`name`, `color`, `primaryLanguage`, `databaseId`) and the `languages` connection.
 *
 * FROZEN CONTRACT (owner P02). Consumers: P04 (live source, capture), P05, compute.
 */

export interface RawRateLimit {
  cost: number;
  remaining: number;
  /** ISO 8601 timestamp. */
  resetAt: string;
}

export interface RawContributionDay {
  /** `YYYY-MM-DD` (GitHub's contribution calendar date). */
  date: string;
  /** 0 = Sunday … 6 = Saturday, as returned by GitHub. */
  weekday: number;
  contributionCount: number;
}

export interface RawContributionWeek {
  contributionDays: RawContributionDay[];
}

export interface RawContributionCalendar {
  totalContributions: number;
  weeks: RawContributionWeek[];
}

export interface RawLanguage {
  name: string;
  /** Linguist color (`#RRGGBB`), or `null` when GitHub has none. */
  color: string | null;
}

export interface RawLanguageEdge {
  /** Bytes of this language in the repository. */
  size: number;
  node: RawLanguage;
}

export interface RawLanguageConnection {
  totalSize: number;
  edges: RawLanguageEdge[] | null;
}

export interface RawRepository {
  nameWithOwner: string;
  url: string;
  isPrivate: boolean;
  isFork: boolean;
  stargazerCount: number;
  primaryLanguage: RawLanguage | null;
  languages: RawLanguageConnection | null;
}

export interface RawCommitContributionsByRepository {
  contributions: { totalCount: number };
  repository: RawRepository;
}

export interface RawReviewContributionsByRepository {
  contributions: { totalCount: number };
  repository: { nameWithOwner: string };
}

export interface RawContributionsCollection {
  /** ISO 8601: the `from` the query was given. */
  startedAt: string;
  /** ISO 8601: the `to` the query was given. */
  endedAt: string;
  hasAnyContributions: boolean;
  hasAnyRestrictedContributions: boolean;
  restrictedContributionsCount: number;
  totalCommitContributions: number;
  totalIssueContributions: number;
  totalPullRequestContributions: number;
  totalPullRequestReviewContributions: number;
  totalRepositoryContributions: number;
  totalRepositoriesWithContributedCommits: number;
  contributionCalendar: RawContributionCalendar;
  commitContributionsByRepository: RawCommitContributionsByRepository[];
  pullRequestReviewContributionsByRepository: RawReviewContributionsByRepository[];
}

export interface RawUserOwner {
  __typename: 'User';
  login: string;
  databaseId: number | null;
  name: string | null;
  avatarUrl: string;
  url: string;
  /** ISO 8601 account creation time. */
  createdAt: string;
  contributionsCollection: RawContributionsCollection;
}

/** Organizations only carry the common `RepositoryOwner` fields we ask for. */
export interface RawOrganizationOwner {
  __typename: 'Organization';
  login: string;
}

export type RawOwner = RawUserOwner | RawOrganizationOwner;

/** The `data` object of the Wrapped query response. */
export interface RawWrappedResponse {
  rateLimit: RawRateLimit | null;
  /** `null` means the login does not exist (bots also resolve to `null`). */
  owner: RawOwner | null;
  mergedPRs: { issueCount: number };
}

export interface RawGraphQLError {
  message: string;
  type?: string;
  path?: (string | number)[];
}

/** The full GraphQL HTTP response body. */
export interface RawGraphQLEnvelope {
  data: RawWrappedResponse | null;
  errors?: RawGraphQLError[];
}

export function isUserOwner(owner: RawOwner | null | undefined): owner is RawUserOwner {
  return owner != null && owner.__typename === 'User';
}
