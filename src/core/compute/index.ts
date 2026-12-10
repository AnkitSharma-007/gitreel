/**
 * `computeWrappedStats`: raw GraphQL response → `WrappedStats` (plan §3.3).
 * Pure and isomorphic: `now` is a parameter, nothing reads the clock.
 */
import { LOW_ACTIVITY_CONTRIBUTIONS } from '@/config/archetypes';
import { periodOf } from '../dates';
import { WrappedError } from '../errors';
import type { RawWrappedResponse } from '../raw';
import { SCHEMA_VERSION, type DataScope, type WrappedStats } from '../types';
import { archetypeSignals, pickArchetype } from './archetype';
import { buildDayGrid, computeCalendar } from './calendar';
import { clampMergedPullRequests, computeTopRepo } from './impact';
import { computeLanguages, visibleRepos } from './languages';
import { computeRhythm } from './rhythm';
import { computeStreaks } from './streaks';

export interface ComputeOptions {
  /** The edition year (normally `TARGET_YEAR`). */
  year: number;
  /** Time of computation; also decides `periodEnd`. */
  now: Date;
  /** Default `'public'`: private repositories are dropped (defense in depth, §1.4). */
  scope?: DataScope;
}

/**
 * Throws `WrappedError('NOT_FOUND')` for `owner: null` and `'IS_ORGANIZATION'` for an
 * organization, so callers can pass any raw response.
 */
export function computeWrappedStats(
  raw: RawWrappedResponse,
  options: ComputeOptions,
): WrappedStats {
  const { year, now, scope = 'public' } = options;
  const owner = raw.owner;
  if (owner == null) throw new WrappedError('NOT_FOUND');
  if (owner.__typename !== 'User') throw new WrappedError('IS_ORGANIZATION');

  const cc = owner.contributionsCollection;
  const period = periodOf(year, now, owner.createdAt);
  const grid = buildDayGrid(cc.contributionCalendar, period);
  const calendar = computeCalendar(grid.counts, year);
  const streaks = computeStreaks(grid.counts, period);
  const rhythm = computeRhythm(grid.counts, grid.weekdays);

  const repos = visibleRepos(cc.commitContributionsByRepository, scope);
  const languages = computeLanguages(repos);
  const topRepo = computeTopRepo(repos);

  const contributions = nonNegative(cc.contributionCalendar.totalContributions);
  const pullRequests = nonNegative(cc.totalPullRequestContributions);
  const mergedRaw = nonNegative(raw.mergedPRs?.issueCount ?? 0);
  const restricted = nonNegative(cc.restrictedContributionsCount);

  const totals: WrappedStats['totals'] = {
    contributions,
    commits: nonNegative(cc.totalCommitContributions),
    pullRequests,
    mergedPullRequests: clampMergedPullRequests(mergedRaw, pullRequests),
    reviews: nonNegative(cc.totalPullRequestReviewContributions),
    issues: nonNegative(cc.totalIssueContributions),
    reposCreated: nonNegative(cc.totalRepositoryContributions),
    reposContributedTo: nonNegative(cc.totalRepositoriesWithContributedCommits),
    restricted,
    activeDays: grid.counts.filter((c) => c > 0).length,
    elapsedDays: period.elapsedDays,
  };

  const archetype = pickArchetype(
    archetypeSignals({ totals, streaks, rhythm, languages, calendar }, mergedRaw),
  );
  const lowActivity = contributions < LOW_ACTIVITY_CONTRIBUTIONS;

  return {
    schemaVersion: SCHEMA_VERSION,
    year,
    generatedAt: now.toISOString(),
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    isYearComplete: period.isYearComplete,
    dataScope: scope,
    profile: {
      login: owner.login,
      name: owner.name?.trim() ? owner.name : null,
      avatarUrl: owner.avatarUrl,
      profileUrl: owner.url,
      accountCreatedAt: owner.createdAt,
    },
    totals,
    calendar,
    streaks,
    rhythm,
    languages,
    topRepo,
    archetype,
    flags: {
      lowActivity,
      hasRestricted: restricted > 0,
      privateContribsLikelyHidden: lowActivity && !cc.hasAnyRestrictedContributions,
    },
  };
}

function nonNegative(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export { archetypeSignals, pickArchetype, scoreArchetypes } from './archetype';
export type { ArchetypeSignals, CandidateScore } from './archetype';
export { computeLevels, nearestRank } from './calendar';
export {
  FALLBACK_LANGUAGE_COLOR,
  IGNORED_LANGUAGES,
  contrastRatio,
  labelToneOn,
  relativeLuminance,
} from './languages';
