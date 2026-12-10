/** Builders for small hand-made raw responses used by the compute tests. */
import type {
  RawCommitContributionsByRepository,
  RawContributionDay,
  RawContributionsCollection,
  RawUserOwner,
  RawWrappedResponse,
} from '@/core/raw';

const DAY = 86_400_000;

export interface RawSpec {
  year: number;
  /** `YYYY-MM-DD` → count. */
  days?: Record<string, number>;
  login?: string;
  name?: string | null;
  createdAt?: string;
  repos?: RawCommitContributionsByRepository[];
  merged?: number;
  hasAnyRestricted?: boolean;
  collection?: Partial<Omit<RawContributionsCollection, 'contributionCalendar'>>;
  totalContributions?: number;
}

/** A full-year calendar (Sunday-start weeks) with the given day counts. */
export function makeRaw(spec: RawSpec): RawWrappedResponse {
  const { year } = spec;
  const days = spec.days ?? {};
  const weeks: { contributionDays: RawContributionDay[] }[] = [];
  let week: RawContributionDay[] = [];
  for (let ms = Date.UTC(year, 0, 1); ms < Date.UTC(year + 1, 0, 1); ms += DAY) {
    const date = new Date(ms).toISOString().slice(0, 10);
    const weekday = new Date(ms).getUTCDay();
    if (weekday === 0 && week.length) {
      weeks.push({ contributionDays: week });
      week = [];
    }
    week.push({ date, weekday, contributionCount: days[date] ?? 0 });
  }
  weeks.push({ contributionDays: week });
  const sum = Object.values(days).reduce((a, b) => a + b, 0);

  const owner: RawUserOwner = {
    __typename: 'User',
    login: spec.login ?? 'Octo-Test',
    databaseId: 1,
    name: spec.name === undefined ? 'Octo Test' : spec.name,
    avatarUrl: 'https://avatars.invalid/octo.png',
    url: 'https://github.com/Octo-Test',
    createdAt: spec.createdAt ?? `${year - 3}-05-05T10:00:00Z`,
    contributionsCollection: {
      startedAt: `${year}-01-01T00:00:00Z`,
      endedAt: `${year}-12-31T23:59:59Z`,
      hasAnyContributions: sum > 0,
      hasAnyRestrictedContributions: spec.hasAnyRestricted ?? false,
      restrictedContributionsCount: 0,
      totalCommitContributions: sum,
      totalIssueContributions: 0,
      totalPullRequestContributions: 0,
      totalPullRequestReviewContributions: 0,
      totalRepositoryContributions: 0,
      totalRepositoriesWithContributedCommits: spec.repos?.length ?? 0,
      contributionCalendar: { totalContributions: spec.totalContributions ?? sum, weeks },
      commitContributionsByRepository: spec.repos ?? [],
      pullRequestReviewContributionsByRepository: [],
      ...spec.collection,
    },
  };
  return { rateLimit: null, owner, mergedPRs: { issueCount: spec.merged ?? 0 } };
}

export interface RepoOpts {
  /** Language → bytes. */
  langs?: Record<string, number>;
  colors?: Record<string, string | null>;
  fork?: boolean;
  isPrivate?: boolean;
  stars?: number;
  primary?: { name: string; color: string | null } | null;
  noLanguageConnection?: boolean;
}

export function repo(
  nameWithOwner: string,
  commits: number,
  opts: RepoOpts = {},
): RawCommitContributionsByRepository {
  const edges = Object.entries(opts.langs ?? {}).map(([name, size]) => ({
    size,
    node: {
      name,
      color: opts.colors?.[name] === undefined ? '#123456' : (opts.colors[name] ?? null),
    },
  }));
  return {
    contributions: { totalCount: commits },
    repository: {
      nameWithOwner,
      url: `https://github.com/${nameWithOwner}`,
      isPrivate: opts.isPrivate ?? false,
      isFork: opts.fork ?? false,
      stargazerCount: opts.stars ?? 0,
      primaryLanguage: opts.primary === undefined ? (edges[0]?.node ?? null) : opts.primary,
      languages: opts.noLanguageConnection
        ? null
        : { totalSize: edges.reduce((a, e) => a + e.size, 0), edges },
    },
  };
}

/** Every date key of `year` matching `pred(weekday, monthIndex)`. */
export function datesWhere(
  year: number,
  pred: (weekday: number, month: number) => boolean,
): string[] {
  const out: string[] = [];
  for (let ms = Date.UTC(year, 0, 1); ms < Date.UTC(year + 1, 0, 1); ms += DAY) {
    const d = new Date(ms);
    if (pred(d.getUTCDay(), d.getUTCMonth())) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export const endOfYear = (year: number) => new Date(Date.UTC(year + 1, 0, 1, 6));
