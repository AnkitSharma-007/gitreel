/**
 * Seeded generator of synthetic fixture personas (plan §8.3).
 *
 * Writes raw GraphQL response envelopes (`{ data }`) to `fixtures/github/{login}.json`.
 * Output is fully determined by `--year` and `--seed`: same inputs, byte-identical
 * files. Every login, name and repository is synthetic (`fixture-*`): no real
 * personal data. Files of other fixtures (e.g. captured ones) are left untouched.
 *
 * Usage: `pnpm fixtures:gen [--year <Y>] [--seed <n>] [--out <dir>]`
 *   --year  defaults to TARGET_YEAR (src/config/app.ts)
 *   --seed  defaults to 1
 *   --out   defaults to fixtures/github
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { TARGET_YEAR } from '../src/config/app';
import type {
  RawCommitContributionsByRepository,
  RawContributionDay,
  RawContributionWeek,
  RawGraphQLEnvelope,
  RawRepository,
  RawReviewContributionsByRepository,
  RawUserOwner,
} from '../src/core/raw';

export const DEFAULT_SEED = 1;

// ── Seeded PRNG ─────────────────────────────────────────────────────────

/** FNV-1a 32-bit hash. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small, fast, seeded; returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Persona model ───────────────────────────────────────────────────────

/** Linguist colors (public data from github-linguist). */
const LANG_COLORS: Record<string, string | null> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Python: '#3572A5',
  Go: '#00ADD8',
  Rust: '#dea584',
  Java: '#b07219',
  Kotlin: '#A97BFF',
  Swift: '#F05138',
  C: '#555555',
  'C++': '#f34b7d',
  'C#': '#178600',
  Ruby: '#701516',
  PHP: '#4F5D95',
  Shell: '#89e051',
  HTML: '#e34c26',
  CSS: '#663399',
  SCSS: '#c6538c',
  Vue: '#41b883',
  Svelte: '#ff3e00',
  Dart: '#00B4AB',
  Elixir: '#6e4a7e',
  Haskell: '#5e5086',
  OCaml: '#ef7a08',
  Zig: '#ec915c',
  Lua: '#000080',
  Scala: '#c22d40',
  Clojure: '#db5855',
  Julia: '#a270ba',
  R: '#198CE7',
  Nix: '#7e7eff',
  HCL: '#844FBA',
  Dockerfile: '#384d54',
  Makefile: '#427819',
  YAML: '#cb171e',
  MDX: '#fcb32c',
  'Jupyter Notebook': '#DA5B0B',
  /** A language without a linguist color (exercises the fallback). */
  'Roff Manpage': null,
};

interface RepoSpec {
  name: string;
  /** Defaults to the persona's login. */
  owner?: string;
  /** Relative share of the persona's commits. */
  weight: number;
  fork?: boolean;
  private?: boolean;
  stars?: number;
  /** Relative byte weights; `{}` = no language data. */
  langs: Record<string, number>;
  /** Relative share of the persona's reviews. */
  reviewWeight?: number;
}

interface ActivitySpec {
  /** P(active) Monday–Friday. */
  weekdayRate: number;
  /** P(active) Saturday/Sunday. */
  weekendRate: number;
  /** Mean contributions on an active weekday (≥ 1). */
  mean: number;
  /** Mean on an active weekend day (defaults to `mean`). */
  weekendMean?: number;
  /** 12 multipliers on rate (capped at 1) and mean. */
  months?: number[];
  /** Forced active runs: `['MM-DD', length]`. Exempt from `maxRun`. */
  streaks?: [string, number][];
  /** Forced inactive ranges `['MM-DD', 'MM-DD']` (inclusive). */
  quiet?: [string, string][];
  /** Random runs longer than this are broken. Default 21. */
  maxRun?: number;
  /** P(burst day ×3–8). Default 0.03. */
  burst?: number;
}

interface Persona {
  login: string;
  name: string | null;
  /** Account age: years before the edition year (Jan–Dec picked by PRNG). */
  createdYearsAgo?: number;
  /** Account created within the year: `'MM-DD'`. */
  createdIn?: string;
  /** Last calendar day returned: `'MM-DD'`. Default `'12-31'`. */
  through?: string;
  activity?: ActivitySpec;
  /** Explicit days `'MM-DD' → count` (added on top of `activity`). */
  days?: Record<string, number>;
  /** Fractions of public contributions. */
  mix?: { reviews?: number; pullRequests?: number; issues?: number; reposCreated?: number };
  /** Merged PRs as a fraction of opened PRs. Default 0.7. */
  mergedRatio?: number;
  /** Absolute overrides. */
  totals?: Partial<
    Record<'reviews' | 'pullRequests' | 'merged' | 'issues' | 'reposCreated', number>
  >;
  /** Private contributions included in the calendar (count only). */
  restricted?: number;
  /** `hasAnyRestrictedContributions` even when `restricted` is 0 (private activity hidden). */
  hiddenPrivate?: boolean;
  repos: RepoSpec[];
}

const C = 'fixture-collective';
const W = 'fixture-works';

const CJK_NAME = '長い表示名のテスト用ユーザー名前とても長いです'.repeat(4).slice(0, 64);

export const PERSONAS: readonly Persona[] = [
  // ── §8.3 personas ──
  {
    login: 'fixture-heavy',
    name: 'Heavy Fixture',
    createdYearsAgo: 9,
    activity: {
      weekdayRate: 0.97,
      weekendRate: 0.85,
      mean: 10,
      streaks: [['02-01', 120]],
      maxRun: 200,
    },
    mix: { reviews: 0.12, pullRequests: 0.08, issues: 0.03, reposCreated: 0.004 },
    mergedRatio: 0.55,
    repos: [
      {
        name: 'engine',
        weight: 30,
        stars: 4210,
        langs: { Rust: 80, C: 12, Shell: 3, Makefile: 2 },
      },
      { name: 'cli', weight: 18, stars: 880, langs: { Rust: 95, Shell: 5 } },
      { name: 'web', weight: 12, stars: 140, langs: { TypeScript: 70, CSS: 20, HTML: 10 } },
      {
        name: 'runtime',
        owner: C,
        weight: 14,
        stars: 15400,
        langs: { Go: 90, Shell: 6, Dockerfile: 4 },
        reviewWeight: 4,
      },
      {
        name: 'docs',
        owner: C,
        weight: 6,
        stars: 300,
        langs: { MDX: 70, JavaScript: 30 },
        reviewWeight: 1,
      },
      { name: 'bench', weight: 5, stars: 22, langs: { Python: 85, Shell: 15 } },
      { name: 'dotfiles', weight: 3, stars: 61, langs: { Lua: 50, Shell: 40, Nix: 10 } },
      { name: 'infra', weight: 4, private: true, stars: 0, langs: { HCL: 90, Shell: 10 } },
    ],
  },
  {
    login: 'fixture-weekend',
    name: 'Weekend Fixture',
    createdYearsAgo: 5,
    activity: { weekdayRate: 0.3, weekendRate: 0.55, mean: 3, weekendMean: 4 },
    mix: { reviews: 0.02, pullRequests: 0.05, issues: 0.04, reposCreated: 0.01 },
    repos: [
      { name: 'side-quest', weight: 6, stars: 37, langs: { Python: 92, Shell: 8 } },
      { name: 'garden-bot', weight: 3, stars: 5, langs: { Python: 70, HTML: 30 } },
    ],
  },
  {
    login: 'fixture-reviewer',
    name: 'Reviewer Fixture',
    createdYearsAgo: 7,
    activity: { weekdayRate: 0.7, weekendRate: 0.05, mean: 3.5 },
    totals: { reviews: 400, pullRequests: 40, merged: 36 },
    mix: { issues: 0.03, reposCreated: 0.002 },
    repos: [
      {
        name: 'platform',
        owner: C,
        weight: 8,
        stars: 9200,
        langs: { Java: 85, Kotlin: 10, Shell: 5 },
        reviewWeight: 6,
      },
      { name: 'gateway', owner: C, weight: 3, stars: 1300, langs: { Go: 100 }, reviewWeight: 3 },
      { name: 'notes', weight: 1, stars: 2, langs: { Shell: 100 } },
    ],
  },
  {
    login: 'fixture-polyglot',
    name: 'Polyglot Fixture',
    createdYearsAgo: 6,
    activity: { weekdayRate: 0.5, weekendRate: 0.25, mean: 3 },
    mix: { reviews: 0.04, pullRequests: 0.06, issues: 0.03, reposCreated: 0.01 },
    repos: [
      { name: 'parser-rs', weight: 5, stars: 210, langs: { Rust: 100 } },
      { name: 'api', weight: 5, stars: 40, langs: { Go: 100 } },
      { name: 'ml-notes', weight: 4, stars: 18, langs: { Python: 100 } },
      { name: 'site', weight: 4, stars: 9, langs: { TypeScript: 80, CSS: 20 } },
      { name: 'compiler', weight: 3, stars: 77, langs: { OCaml: 100 } },
      { name: 'phone', weight: 3, stars: 3, langs: { Kotlin: 100 } },
      { name: 'synth', weight: 2.5, stars: 12, langs: { Zig: 100 } },
      { name: 'scripts', weight: 0.5, stars: 0, langs: { Shell: 100 } },
    ],
  },
  {
    login: 'fixture-sprinter',
    name: 'Sprinter Fixture',
    createdYearsAgo: 3,
    activity: {
      weekdayRate: 0.35,
      weekendRate: 0.2,
      mean: 3,
      months: [0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 2.4, 0.6, 0.6],
    },
    mix: { reviews: 0.03, pullRequests: 0.06, issues: 0.05, reposCreated: 0.01 },
    repos: [
      { name: 'jam-game', weight: 6, stars: 64, langs: { 'C#': 80, Shell: 4, CSS: 16 } },
      { name: 'portfolio', weight: 2, stars: 1, langs: { Svelte: 60, CSS: 30, JavaScript: 10 } },
    ],
  },
  {
    login: 'fixture-newbie',
    name: 'Newbie Fixture',
    createdIn: '09-14',
    activity: { weekdayRate: 0.22, weekendRate: 0.15, mean: 1.6, maxRun: 6 },
    mix: { pullRequests: 0.08, issues: 0.08, reposCreated: 0.08 },
    repos: [
      { name: 'hello-world', weight: 3, stars: 0, langs: { HTML: 60, CSS: 40 } },
      { name: 'first-app', weight: 2, stars: 1, langs: { JavaScript: 100 } },
    ],
  },
  { login: 'fixture-zero', name: 'Zero Fixture', createdYearsAgo: 4, repos: [] },
  {
    login: 'fixture-private',
    name: 'Private Fixture',
    createdYearsAgo: 8,
    activity: { weekdayRate: 0.5, weekendRate: 0.05, mean: 5.2 },
    restricted: 600,
    mix: { pullRequests: 0.02 },
    repos: [{ name: 'oss-patch', owner: C, weight: 1, stars: 5600, langs: { Ruby: 100 } }],
  },
  {
    login: 'fixture-stress',
    name: CJK_NAME,
    createdYearsAgo: 15,
    activity: { weekdayRate: 0.97, weekendRate: 0.97, mean: 3200, maxRun: 18, burst: 0 },
    mix: { reviews: 0.1, pullRequests: 0.06, issues: 0.04, reposCreated: 0.001 },
    mergedRatio: 0.8,
    repos: [
      {
        name: 'an-extremely-long-repository-name-that-keeps-going-for-layout-and-text-fitting-tests',
        weight: 20,
        stars: 1_234_567,
        langs: {
          TypeScript: 30,
          Rust: 4,
          Go: 4,
          Python: 4,
          C: 4,
          'C++': 4,
          Java: 4,
          Ruby: 4,
          Swift: 4,
          Kotlin: 4,
        },
      },
      { name: 'mono', weight: 20, stars: 987_654, langs: { Rust: 26, Go: 6, Python: 6, Shell: 2 } },
      {
        name: 'zoo',
        weight: 20,
        stars: 54_321,
        langs: { Python: 20, Go: 16, C: 16, 'C++': 16, Java: 10, Ruby: 10, Swift: 6, Kotlin: 6 },
      },
      {
        name: 'legacy',
        weight: 15,
        stars: 1_000,
        langs: { Java: 50, Ruby: 30, 'Roff Manpage': 20 },
      },
    ],
  },
  {
    login: 'fixture-flaky',
    name: 'Flaky Fixture',
    createdYearsAgo: 2,
    activity: { weekdayRate: 0.4, weekendRate: 0.1, mean: 2.5 },
    mix: { reviews: 0.05, pullRequests: 0.07, issues: 0.03, reposCreated: 0.01 },
    repos: [
      { name: 'retry-kit', weight: 4, stars: 33, langs: { TypeScript: 90, JavaScript: 10 } },
      { name: 'status-page', weight: 1, stars: 2, langs: { Go: 100 } },
    ],
  },

  // ── Extra personas (archetype coverage and edge cases) ──
  {
    login: 'fixture-streaker',
    name: 'Streak Fixture',
    createdYearsAgo: 4,
    activity: { weekdayRate: 0.4, weekendRate: 0.2, mean: 2.2, streaks: [['05-03', 47]] },
    mix: { reviews: 0.04, pullRequests: 0.06, issues: 0.03, reposCreated: 0.01 },
    repos: [{ name: 'daily-log', weight: 3, stars: 12, langs: { Go: 88, Makefile: 12 } }],
  },
  {
    login: 'fixture-ironman',
    name: 'Ironman Fixture',
    createdYearsAgo: 10,
    activity: {
      weekdayRate: 0.9,
      weekendRate: 0.5,
      mean: 6,
      streaks: [['01-02', 130]],
      maxRun: 200,
    },
    mix: { reviews: 0.08, pullRequests: 0.06, issues: 0.02, reposCreated: 0.003 },
    repos: [
      { name: 'kernel-mod', weight: 5, stars: 802, langs: { C: 90, Makefile: 6, Shell: 4 } },
      { name: 'tools', weight: 2, stars: 90, langs: { Python: 70, Shell: 30 } },
    ],
  },
  {
    login: 'fixture-saturday',
    name: 'Saturday Fixture',
    createdYearsAgo: 3,
    activity: { weekdayRate: 0.32, weekendRate: 0.45, mean: 2.5, weekendMean: 3 },
    mix: { pullRequests: 0.05, issues: 0.05, reposCreated: 0.01 },
    repos: [
      { name: 'homelab', weight: 4, stars: 41, langs: { Nix: 60, Shell: 25, YAML: 15 } },
      { name: 'bike-tracker', weight: 2, stars: 3, langs: { Dart: 100 } },
    ],
  },
  {
    login: 'fixture-nightshift',
    name: null,
    createdYearsAgo: 2,
    activity: { weekdayRate: 0.18, weekendRate: 0.45, mean: 2, weekendMean: 2.6 },
    mix: { pullRequests: 0.04, issues: 0.06, reposCreated: 0.02 },
    repos: [{ name: 'rpg-mods', weight: 2, stars: 7, langs: { Lua: 100 } }],
  },
  {
    login: 'fixture-gatekeeper',
    name: 'Gatekeeper Fixture',
    createdYearsAgo: 6,
    activity: { weekdayRate: 0.55, weekendRate: 0.03, mean: 2.5 },
    totals: { reviews: 130, pullRequests: 32, merged: 30 },
    repos: [
      {
        name: 'sdk',
        owner: W,
        weight: 3,
        stars: 2400,
        langs: { TypeScript: 100 },
        reviewWeight: 5,
      },
      {
        name: 'infra-modules',
        owner: W,
        weight: 1,
        stars: 310,
        langs: { HCL: 100 },
        reviewWeight: 2,
      },
    ],
  },
  {
    login: 'fixture-tinkerer',
    name: 'Tinkerer Fixture',
    createdYearsAgo: 5,
    activity: { weekdayRate: 0.35, weekendRate: 0.35, mean: 2.4 },
    mix: { pullRequests: 0.05, issues: 0.04, reposCreated: 0.02 },
    repos: [
      { name: 'robot-arm', weight: 3.4, stars: 120, langs: { 'C++': 100 } },
      { name: 'arm-ui', weight: 2, stars: 9, langs: { Python: 100 } },
      { name: 'arm-web', weight: 1.8, stars: 2, langs: { JavaScript: 100 } },
      { name: 'firmware-tools', weight: 1.4, stars: 4, langs: { Rust: 100 } },
      { name: 'cad-scripts', weight: 1.4, stars: 1, langs: { Julia: 100 } },
      { name: 'telemetry', weight: 1.2, stars: 0, langs: { Elixir: 100 } },
    ],
  },
  {
    login: 'fixture-merger',
    name: 'Merger Fixture',
    createdYearsAgo: 6,
    activity: { weekdayRate: 0.5, weekendRate: 0.05, mean: 3 },
    totals: { pullRequests: 150, merged: 128, reviews: 60 },
    repos: [
      {
        name: 'monorepo',
        owner: W,
        weight: 5,
        stars: 1800,
        langs: { TypeScript: 85, CSS: 10, Shell: 5 },
        reviewWeight: 1,
      },
      {
        name: 'design-system',
        owner: W,
        weight: 2,
        stars: 650,
        langs: { TypeScript: 70, SCSS: 30 },
      },
    ],
  },
  {
    login: 'fixture-dual',
    name: 'Dual Fixture',
    createdYearsAgo: 7,
    activity: { weekdayRate: 0.62, weekendRate: 0.02, mean: 3.5, maxRun: 10 },
    totals: { pullRequests: 160, merged: 140, reviews: 300 },
    repos: [
      {
        name: 'payments',
        owner: C,
        weight: 3,
        stars: 700,
        langs: { Kotlin: 70, Java: 30 },
        reviewWeight: 3,
      },
      { name: 'ledger', owner: C, weight: 2, stars: 210, langs: { Scala: 100 }, reviewWeight: 1 },
    ],
  },
  {
    login: 'fixture-maintainer',
    name: 'Maintainer Fixture',
    createdYearsAgo: 11,
    activity: { weekdayRate: 0.45, weekendRate: 0.2, mean: 2.5 },
    totals: { pullRequests: 70, merged: 62, reviews: 40 },
    repos: [
      {
        name: 'http-lib',
        weight: 4,
        stars: 12_800,
        langs: { Python: 95, Makefile: 5 },
        reviewWeight: 1,
      },
    ],
  },
  {
    login: 'fixture-hackathon',
    name: 'Hackathon Fixture',
    createdYearsAgo: 2,
    activity: {
      weekdayRate: 0.28,
      weekendRate: 0.25,
      mean: 2.5,
      months: [0.7, 0.7, 3.0, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7],
    },
    mix: { pullRequests: 0.05, issues: 0.04, reposCreated: 0.03 },
    repos: [
      { name: 'hack-week', weight: 4, stars: 15, langs: { Vue: 60, TypeScript: 40 } },
      { name: 'notes', weight: 1, stars: 0, langs: { MDX: 100 } },
    ],
  },
  {
    login: 'fixture-burst',
    name: 'Burst Fixture',
    createdYearsAgo: 4,
    activity: {
      weekdayRate: 0.2,
      weekendRate: 0.15,
      mean: 2,
      months: [0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 4.5, 0.4],
    },
    mix: { pullRequests: 0.04, issues: 0.02, reposCreated: 0.01 },
    repos: [{ name: 'advent-solutions', weight: 1, stars: 28, langs: { Haskell: 100 } }],
  },
  {
    login: 'fixture-marathon',
    name: 'Marathon Fixture',
    createdYearsAgo: 8,
    activity: { weekdayRate: 0.86, weekendRate: 0.55, mean: 2.4, maxRun: 20 },
    mix: { reviews: 0.06, pullRequests: 0.05, issues: 0.02, reposCreated: 0.003 },
    repos: [
      { name: 'service', owner: W, weight: 4, stars: 340, langs: { Go: 100 } },
      { name: 'charts', owner: W, weight: 1, stars: 55, langs: { YAML: 70, Shell: 30 } },
    ],
  },
  {
    login: 'fixture-daily',
    name: 'Daily Fixture',
    createdYearsAgo: 5,
    activity: { weekdayRate: 0.97, weekendRate: 0.9, mean: 1.8, maxRun: 24, burst: 0 },
    mix: { pullRequests: 0.03, issues: 0.02, reposCreated: 0.002 },
    repos: [{ name: 'til', weight: 1, stars: 410, langs: { MDX: 100 } }],
  },
  {
    login: 'fixture-cannon',
    name: 'Cannon Fixture',
    createdYearsAgo: 6,
    activity: { weekdayRate: 0.5, weekendRate: 0.15, mean: 12, maxRun: 12 },
    mix: { reviews: 0.03, pullRequests: 0.03, issues: 0.01, reposCreated: 0.002 },
    repos: [
      { name: 'data-pipeline', weight: 4, stars: 230, langs: { Python: 75, Shell: 25 } },
      { name: 'etl-configs', weight: 2, stars: 3, langs: { YAML: 90, Python: 10 } },
    ],
  },

  // ── Edge cases (mostly steady-shipper / quiet-builder) ──
  {
    login: 'fixture-steady',
    name: 'Steady Fixture',
    createdYearsAgo: 3,
    activity: { weekdayRate: 0.45, weekendRate: 0.08, mean: 2.2 },
    mix: { reviews: 0.06, pullRequests: 0.07, issues: 0.03, reposCreated: 0.01 },
    repos: [
      { name: 'crm', owner: W, weight: 3, stars: 12, langs: { PHP: 80, JavaScript: 15, CSS: 5 } },
      { name: 'wiki', weight: 1, stars: 0, langs: { MDX: 100 } },
    ],
  },
  {
    login: 'fixture-casual',
    name: 'Casual Fixture',
    createdYearsAgo: 1,
    activity: { weekdayRate: 0.16, weekendRate: 0.1, mean: 1.8 },
    mix: { pullRequests: 0.05, issues: 0.05, reposCreated: 0.04 },
    repos: [{ name: 'recipes', weight: 1, stars: 1, langs: { JavaScript: 70, HTML: 30 } }],
  },
  {
    login: 'fixture-forks',
    name: 'Forks Fixture',
    createdYearsAgo: 3,
    activity: { weekdayRate: 0.3, weekendRate: 0.1, mean: 2 },
    mix: { pullRequests: 0.1, issues: 0.02 },
    repos: [
      { name: 'runtime', weight: 3, fork: true, stars: 2, langs: { Go: 90, Shell: 10 } },
      { name: 'docs', weight: 1, fork: true, stars: 0, langs: { MDX: 80, JavaScript: 20 } },
    ],
  },
  {
    login: 'fixture-nolang',
    name: 'No Language Fixture',
    createdYearsAgo: 2,
    activity: { weekdayRate: 0.25, weekendRate: 0.1, mean: 1.5 },
    mix: { issues: 0.1, reposCreated: 0.02 },
    repos: [
      { name: 'notes', weight: 2, stars: 0, langs: {} },
      { name: 'empty-repo', weight: 1, stars: 0, langs: {} },
    ],
  },
  {
    login: 'fixture-halfyear',
    name: 'Half Year Fixture',
    createdYearsAgo: 4,
    through: '06-30',
    activity: { weekdayRate: 0.5, weekendRate: 0.1, mean: 2.4 },
    mix: { reviews: 0.05, pullRequests: 0.06, issues: 0.03, reposCreated: 0.01 },
    repos: [
      { name: 'thesis', weight: 1, stars: 4, langs: { R: 60, Python: 30, 'Jupyter Notebook': 10 } },
    ],
  },
  {
    login: 'fixture-quiet',
    name: 'Quiet Fixture',
    createdYearsAgo: 6,
    hiddenPrivate: true,
    days: { '02-11': 1, '04-03': 2, '08-21': 1, '11-05': 2 },
    mix: { issues: 0.5 },
    repos: [{ name: 'tiny', weight: 1, stars: 0, langs: { Shell: 100 } }],
  },
];

/** Logins with special `FixtureSource` behavior that also need a file. */
const STATIC_FIXTURES: Record<string, RawGraphQLEnvelope['data']> = {
  'fixture-org': {
    rateLimit: null,
    owner: { __typename: 'Organization', login: 'fixture-org' },
    mergedPRs: { issueCount: 0 },
  },
  'fixture-missing': { rateLimit: null, owner: null, mergedPRs: { issueCount: 0 } },
};

// ── Generation ──────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const dateKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const mmddToMs = (year: number, mmdd: string) => Date.parse(`${year}-${mmdd}T00:00:00Z`);

function generateCounts(p: Persona, year: number, rand: () => number) {
  const startMs = Date.UTC(year, 0, 1);
  const createdMs = p.createdIn ? mmddToMs(year, p.createdIn) : startMs;
  const throughMs = mmddToMs(year, p.through ?? '12-31');
  const days: { ms: number; count: number }[] = [];
  for (let ms = startMs; ms <= throughMs; ms += DAY_MS) days.push({ ms, count: 0 });

  const a = p.activity;
  if (a) {
    const forced = new Set<number>();
    for (const [mmdd, len] of a.streaks ?? []) {
      const s = mmddToMs(year, mmdd);
      for (let k = 0; k < len; k++) forced.add(s + k * DAY_MS);
    }
    const quiet = (ms: number) =>
      (a.quiet ?? []).some(([f, t]) => ms >= mmddToMs(year, f) && ms <= mmddToMs(year, t));

    for (const d of days) {
      const date = new Date(d.ms);
      const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
      const mult = a.months?.[date.getUTCMonth()] ?? 1;
      const rate = Math.min(1, (weekend ? a.weekendRate : a.weekdayRate) * mult);
      const mean = (weekend ? (a.weekendMean ?? a.mean) : a.mean) * Math.max(1, mult);
      // Always draw the same number of values per day so personas stay stable.
      const uActive = rand();
      const uCount = rand();
      const uBurst = rand();
      const uMult = rand();
      if (d.ms < createdMs || quiet(d.ms)) continue;
      if (!forced.has(d.ms) && uActive >= rate) continue;
      let c = 1 + Math.floor(-Math.log(1 - uCount) * Math.max(0, mean - 1));
      if (uBurst < (a.burst ?? 0.03)) c *= 3 + Math.floor(uMult * 6);
      d.count = c;
    }

    // Break random runs longer than maxRun (forced streaks are exempt).
    const maxRun = a.maxRun ?? 21;
    let run = 0;
    for (const d of days) {
      if (d.count > 0 && !forced.has(d.ms)) {
        run += 1;
        if (run > maxRun) {
          d.count = 0;
          run = 0;
        }
      } else if (d.count > 0) {
        run += 1;
      } else {
        run = 0;
      }
    }
  }
  for (const [mmdd, c] of Object.entries(p.days ?? {})) {
    const ms = mmddToMs(year, mmdd);
    const d = days.find((x) => x.ms === ms);
    if (d && ms >= createdMs) d.count += c;
  }
  return { days, createdMs, throughMs };
}

function toWeeks(days: { ms: number; count: number }[]): RawContributionWeek[] {
  const weeks: RawContributionWeek[] = [];
  let current: RawContributionDay[] = [];
  for (const d of days) {
    const weekday = new Date(d.ms).getUTCDay();
    if (weekday === 0 && current.length > 0) {
      weeks.push({ contributionDays: current });
      current = [];
    }
    current.push({ date: dateKey(d.ms), weekday, contributionCount: d.count });
  }
  if (current.length > 0) weeks.push({ contributionDays: current });
  return weeks;
}

/** Splits `total` into integer parts proportional to `weights` (largest remainder). */
function apportion(total: number, weights: number[]): number[] {
  const sum = weights.reduce((x, y) => x + y, 0);
  if (sum <= 0 || total <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (w / sum) * total);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((x, y) => x + y, 0);
  const order = exact
    .map((e, i) => ({ i, r: e - Math.floor(e) }))
    .sort((x, y) => y.r - x.r || x.i - y.i);
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i] = (parts[i] ?? 0) + 1;
    left -= 1;
  }
  return parts;
}

export function generatePersona(p: Persona, year: number, seed: number): RawGraphQLEnvelope {
  const rand = mulberry32(fnv1a(`${seed}:${p.login}`));
  const { days, createdMs, throughMs } = generateCounts(p, year, rand);
  const total = days.reduce((x, d) => x + d.count, 0);
  const restricted = Math.min(total, p.restricted ?? 0);
  const pub = total - restricted;

  const mix = p.mix ?? {};
  const t = p.totals ?? {};
  let reviews = t.reviews ?? Math.round(pub * (mix.reviews ?? 0));
  let pullRequests = t.pullRequests ?? Math.round(pub * (mix.pullRequests ?? 0));
  let issues = t.issues ?? Math.round(pub * (mix.issues ?? 0));
  let reposCreated = t.reposCreated ?? Math.round(pub * (mix.reposCreated ?? 0));
  const nonCommit = reviews + pullRequests + issues + reposCreated;
  if (nonCommit > pub) {
    const k = pub / nonCommit;
    [reviews, pullRequests, issues, reposCreated] = [
      reviews,
      pullRequests,
      issues,
      reposCreated,
    ].map((v) => Math.floor(v * k)) as [number, number, number, number];
  }
  const commits = pub - reviews - pullRequests - issues - reposCreated;
  const merged = t.merged ?? Math.round(pullRequests * (p.mergedRatio ?? 0.7));

  const repoCommits = apportion(
    commits,
    p.repos.map((r) => r.weight),
  );
  const commitRepos: RawCommitContributionsByRepository[] = p.repos
    .map((r, i) => ({ r, c: repoCommits[i] ?? 0 }))
    .filter(({ c }) => c > 0)
    .sort((x, y) => y.c - x.c)
    .map(({ r, c }) => ({ contributions: { totalCount: c }, repository: buildRepo(p, r, rand) }));

  const reviewWeights = p.repos.map((r) => r.reviewWeight ?? 0);
  const repoReviews = apportion(reviews, reviewWeights);
  const reviewRepos: RawReviewContributionsByRepository[] = p.repos
    .map((r, i) => ({ r, c: repoReviews[i] ?? 0 }))
    .filter(({ c }) => c > 0)
    .sort((x, y) => y.c - x.c)
    .map(({ r, c }) => ({
      contributions: { totalCount: c },
      repository: { nameWithOwner: `${r.owner ?? p.login}/${r.name}` },
    }));

  const created = p.createdIn
    ? new Date(createdMs + Math.floor(rand() * 86_000) * 1000)
    : new Date(
        Date.UTC(
          year - (p.createdYearsAgo ?? 1),
          Math.floor(rand() * 12),
          1 + Math.floor(rand() * 28),
          Math.floor(rand() * 24),
          Math.floor(rand() * 60),
          Math.floor(rand() * 60),
        ),
      );

  const owner: RawUserOwner = {
    __typename: 'User',
    login: p.login,
    databaseId: 900_000_000 + (fnv1a(p.login) % 1_000_000),
    name: p.name,
    avatarUrl: `https://avatars.invalid/${p.login}.png`,
    url: `https://github.com/${p.login}`,
    createdAt: iso(created.getTime()),
    contributionsCollection: {
      startedAt: `${year}-01-01T00:00:00Z`,
      endedAt: `${dateKey(throughMs)}T23:59:59Z`,
      hasAnyContributions: total > 0,
      hasAnyRestrictedContributions: restricted > 0 || p.hiddenPrivate === true,
      restrictedContributionsCount: restricted,
      totalCommitContributions: commits,
      totalIssueContributions: issues,
      totalPullRequestContributions: pullRequests,
      totalPullRequestReviewContributions: reviews,
      totalRepositoryContributions: reposCreated,
      totalRepositoriesWithContributedCommits: commitRepos.length,
      contributionCalendar: { totalContributions: total, weeks: toWeeks(days) },
      commitContributionsByRepository: commitRepos,
      pullRequestReviewContributionsByRepository: reviewRepos,
    },
  };

  return {
    data: {
      rateLimit: { cost: 1, remaining: 4999, resetAt: `${dateKey(throughMs)}T12:00:00Z` },
      owner,
      mergedPRs: { issueCount: merged },
    },
  };
}

function buildRepo(p: Persona, r: RepoSpec, rand: () => number): RawRepository {
  const scale = 20_000 + Math.floor(rand() * 480_000);
  const edges = Object.entries(r.langs)
    .filter(([, w]) => w > 0)
    .map(([name, w]) => ({
      size: Math.max(1, Math.round(w * scale)),
      node: { name, color: LANG_COLORS[name] ?? null },
    }))
    .sort((x, y) => y.size - x.size || (x.node.name < y.node.name ? -1 : 1));
  const nameWithOwner = `${r.owner ?? p.login}/${r.name}`;
  return {
    nameWithOwner,
    url: `https://github.com/${nameWithOwner}`,
    isPrivate: r.private === true,
    isFork: r.fork === true,
    stargazerCount: r.stars ?? 0,
    primaryLanguage: edges[0]?.node ?? null,
    languages: { totalSize: edges.reduce((x, e) => x + e.size, 0), edges },
  };
}

function iso(ms: number): string {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Every generated fixture, keyed by login. */
export function generateFixtures(
  year: number,
  seed = DEFAULT_SEED,
): Map<string, RawGraphQLEnvelope> {
  const out = new Map<string, RawGraphQLEnvelope>();
  for (const p of PERSONAS) out.set(p.login, generatePersona(p, year, seed));
  for (const [login, data] of Object.entries(STATIC_FIXTURES)) out.set(login, { data });
  return out;
}

/** Pretty JSON with one calendar day per line (keeps files readable and diffable). */
export function serializeFixture(envelope: RawGraphQLEnvelope): string {
  return (
    JSON.stringify(envelope, null, 2).replace(
      /\{\n\s+"date": "([^"]+)",\n\s+"weekday": (\d),\n\s+"contributionCount": (\d+)\n\s+\}/g,
      '{ "date": "$1", "weekday": $2, "contributionCount": $3 }',
    ) + '\n'
  );
}

function parseArgs(argv: string[]): { year: number; seed: number; out: string } {
  const get = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const year = Number(get('--year') ?? TARGET_YEAR);
  const seed = Number(get('--seed') ?? DEFAULT_SEED);
  if (!Number.isInteger(year) || year < 2008 || year > 9999) throw new Error(`invalid --year`);
  if (!Number.isInteger(seed)) throw new Error(`invalid --seed`);
  const root = fileURLToPath(new URL('..', import.meta.url));
  return { year, seed, out: resolve(get('--out') ?? join(root, 'fixtures', 'github')) };
}

function main(): void {
  const { year, seed, out } = parseArgs(process.argv.slice(2));
  mkdirSync(out, { recursive: true });
  const fixtures = generateFixtures(year, seed);
  for (const [login, env] of fixtures)
    writeFileSync(join(out, `${login}.json`), serializeFixture(env));
  console.log(`fixtures:gen wrote ${fixtures.size} fixtures for ${year} (seed ${seed}) to ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
