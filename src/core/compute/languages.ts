/**
 * Language weighting (plan §3.3.3).
 */
import type { RawCommitContributionsByRepository, RawLanguage } from '../raw';
import type { DataScope, LanguageShare, WrappedStats } from '../types';

/** Color for languages without a linguist color. */
export const FALLBACK_LANGUAGE_COLOR = '#8B949E';
/** Per-repo byte share below which a language is noise (vendored/config). */
export const REPO_LANGUAGE_MIN_SHARE = 0.05;
/** Overall share at which a language counts toward `distinctCount`. */
export const DISTINCT_LANGUAGE_MIN_SHARE = 0.05;
/** Weight of commits to forks (often upstream code the user didn't write). */
export const FORK_WEIGHT = 0.5;
export const TOP_LANGUAGES = 4;
/**
 * Languages dropped before weighting. Empty by default. Candidate for review:
 * `Jupyter Notebook`, whose byte sizes are inflated by cell outputs.
 */
export const IGNORED_LANGUAGES: readonly string[] = [];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function languageColor(lang: RawLanguage | null | undefined): string {
  const c = lang?.color;
  return c && HEX_COLOR.test(c) ? c.toUpperCase() : FALLBACK_LANGUAGE_COLOR;
}

/** Repos that count for the given scope: private repos are dropped under `public`. */
export function visibleRepos(
  repos: readonly RawCommitContributionsByRepository[],
  scope: DataScope,
): RawCommitContributionsByRepository[] {
  return repos.filter((r) => scope !== 'public' || !r.repository.isPrivate);
}

/** Per-repo language byte shares after dropping < 5% noise and renormalizing. */
export function repoLanguageShares(
  repo: RawCommitContributionsByRepository['repository'],
  ignored: readonly string[] = IGNORED_LANGUAGES,
): { lang: RawLanguage; share: number }[] {
  const edges = (repo.languages?.edges ?? []).filter(
    (e) => e.size > 0 && !ignored.includes(e.node.name),
  );
  if (edges.length === 0) {
    const p = repo.primaryLanguage;
    return p && !ignored.includes(p.name) ? [{ lang: p, share: 1 }] : [];
  }
  const total = edges.reduce((a, e) => a + e.size, 0);
  const kept = edges.filter((e) => e.size / total >= REPO_LANGUAGE_MIN_SHARE);
  const keptTotal = kept.reduce((a, e) => a + e.size, 0);
  return kept.map((e) => ({ lang: e.node, share: e.size / keptTotal }));
}

/**
 * `score_l = Σ_r w_r · c_r · s_{r,l}` with `w_r = 0.5` for forks, `share_l = score_l / Σ score`.
 * Top 4 by share (ties → name asc); `otherShare = 1 − Σ top`.
 */
export function computeLanguages(
  repos: readonly RawCommitContributionsByRepository[],
  ignored: readonly string[] = IGNORED_LANGUAGES,
): WrappedStats['languages'] {
  const scores = new Map<string, { score: number; color: string }>();
  for (const { contributions, repository } of repos) {
    const c = Math.max(0, contributions.totalCount);
    if (c === 0) continue;
    const w = repository.isFork ? FORK_WEIGHT : 1;
    for (const { lang, share } of repoLanguageShares(repository, ignored)) {
      const entry = scores.get(lang.name) ?? { score: 0, color: languageColor(lang) };
      entry.score += w * c * share;
      scores.set(lang.name, entry);
    }
  }

  const sum = [...scores.values()].reduce((a, e) => a + e.score, 0);
  if (sum <= 0) return { top: [], otherShare: 0, distinctCount: 0 };

  const all: LanguageShare[] = [...scores.entries()]
    .map(([name, e]) => ({ name, color: e.color, share: e.score / sum }))
    .sort((a, b) => b.share - a.share || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const top = all.slice(0, TOP_LANGUAGES);
  const rest = 1 - top.reduce((a, l) => a + l.share, 0);
  return {
    top,
    otherShare: rest < 1e-9 ? 0 : rest,
    distinctCount: all.filter((l) => l.share >= DISTINCT_LANGUAGE_MIN_SHARE).length,
  };
}

/** WCAG 2.x relative luminance of a `#RRGGBB` color. */
export function relativeLuminance(hex: string): number {
  const h = HEX_COLOR.test(hex) ? hex : FALLBACK_LANGUAGE_COLOR;
  const channel = (i: number) => {
    const v = parseInt(h.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** WCAG contrast ratio between two `#RRGGBB` colors (1..21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Which label color reads best on a language-colored background: `'light'` (white)
 * or `'dark'` (ink), whichever has the higher WCAG contrast against `background`.
 */
export function labelToneOn(background: string, ink = '#07070C'): 'light' | 'dark' {
  return contrastRatio(background, '#FFFFFF') >= contrastRatio(background, ink) ? 'light' : 'dark';
}
