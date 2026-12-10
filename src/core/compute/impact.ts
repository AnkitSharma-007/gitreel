/**
 * Impact and top repo (plan §3.3.4).
 */
import type { RawCommitContributionsByRepository } from '../raw';
import type { WrappedStats } from '../types';
import { languageColor } from './languages';

/**
 * `argmax c_r` over the visible repos (ties → more stars, then `nameWithOwner` asc).
 * `null` when there is no repo with at least one commit.
 */
export function computeTopRepo(
  repos: readonly RawCommitContributionsByRepository[],
): WrappedStats['topRepo'] {
  let best: RawCommitContributionsByRepository | null = null;
  for (const r of repos) {
    if (r.contributions.totalCount <= 0) continue;
    if (best === null || compareRepos(r, best) < 0) best = r;
  }
  if (best === null) return null;
  const { repository: repo } = best;
  return {
    nameWithOwner: repo.nameWithOwner,
    url: repo.url,
    stars: Math.max(0, repo.stargazerCount),
    commits: best.contributions.totalCount,
    primaryLanguage: repo.primaryLanguage
      ? { name: repo.primaryLanguage.name, color: languageColor(repo.primaryLanguage) }
      : null,
  };
}

/** Negative when `a` ranks before `b`. */
function compareRepos(
  a: RawCommitContributionsByRepository,
  b: RawCommitContributionsByRepository,
): number {
  return (
    b.contributions.totalCount - a.contributions.totalCount ||
    b.repository.stargazerCount - a.repository.stargazerCount ||
    (a.repository.nameWithOwner < b.repository.nameWithOwner
      ? -1
      : a.repository.nameWithOwner > b.repository.nameWithOwner
        ? 1
        : 0)
  );
}

/**
 * Search counts merged PRs with a slightly different scope than the contributions
 * collection, so the merged count is clamped to the opened count only when that is
 * positive and smaller.
 */
export function clampMergedPullRequests(merged: number, opened: number): number {
  const m = Math.max(0, merged);
  return opened > 0 && opened < m ? opened : m;
}
