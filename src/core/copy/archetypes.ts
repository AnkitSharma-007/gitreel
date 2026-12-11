/**
 * Archetype names, Clean/Roast blurbs (3 variants each) and the "why this badge?"
 * explainer (plan §3.3.5). The explainer reads `stats.archetype.signals` and the
 * thresholds in `src/config/archetypes.ts`, so it always matches the formula.
 */
import { ARCHETYPE_THRESHOLDS as TH, LOW_ACTIVITY_CONTRIBUTIONS } from '@/config/archetypes';
import type { ArchetypeId, Tone, WrappedStats } from '@/core/types';

import { aNumber, count, formatNumber, formatPercent, monthName } from './context';

export interface ArchetypeCopy {
  readonly name: string;
  /** Indefinite article for "I'm a/an {name}". */
  readonly article: 'a' | 'an';
  /** One-line blurbs, 3 per tone. */
  readonly blurbs: { readonly [T in Tone]: readonly [string, string, string] };
}

export const ARCHETYPES: { readonly [A in ArchetypeId]: ArchetypeCopy } = {
  'streak-machine': {
    name: 'Streak Machine',
    article: 'a',
    blurbs: {
      clean: [
        'You showed up day after day. Consistency is your superpower.',
        'Habits beat motivation, and you proved it all year.',
        'Day after day after day. Your graph is a chain of wins.',
      ],
      roast: [
        'You treat the green square like a daily alarm you can’t snooze.',
        'Rest days exist. Your graph has simply never met one.',
        'Your streak has a streak. Please let the keyboard cool down.',
      ],
    },
  },
  'weekend-warrior': {
    name: 'Weekend Warrior',
    article: 'a',
    blurbs: {
      clean: [
        'Weekends are when your best ideas ship. Passion shows.',
        'Saturday mornings, side projects, big energy.',
        'You build for the love of it, especially on weekends.',
      ],
      roast: [
        'Weekdays are a warm-up. The real commits wait for Saturday.',
        'Your weekend plans are mostly pull requests.',
        'Sunday brunch is a rumor. Sunday push is a ritual.',
      ],
    },
  },
  reviewer: {
    name: 'Code Reviewer',
    article: 'a',
    blurbs: {
      clean: [
        'You make everyone’s code better. Teams run on reviewers like you.',
        'Thoughtful reviews, every time. Quality has a guardian.',
        'You read more code than you write, and it shows in the results.',
      ],
      roast: [
        'You leave more comments than code. Every diff fears you.',
        'Nit, nit, nit, approve. A true artist of the review.',
        'You have opinions about every line, and a review for each one.',
      ],
    },
  },
  polyglot: {
    name: 'Polyglot',
    article: 'a',
    blurbs: {
      clean: [
        'Many languages, one builder. You pick the right tool every time.',
        'You switch stacks like other people switch tabs.',
        'Fluent in many syntaxes. Range like yours is rare.',
      ],
      roast: [
        'So many languages, still no favorite. Commitment issues, but for syntax.',
        'Your editor has more language plugins than you have finished projects.',
        'You collect languages the way some people collect houseplants.',
      ],
    },
  },
  'merge-machine': {
    name: 'Merge Machine',
    article: 'a',
    blurbs: {
      clean: [
        'You don’t just open pull requests. You land them.',
        'Idea, branch, review, merge. Repeat. You ship.',
        'A steady stream of merged work. That is real impact.',
      ],
      roast: [
        'The merge button has your fingerprints worn into it.',
        'You merge faster than CI can finish its coffee.',
        'So many merges, the main branch needs a nap.',
      ],
    },
  },
  sprinter: {
    name: 'Sprinter',
    article: 'a',
    blurbs: {
      clean: [
        'When inspiration strikes, you go all in. Big bursts, big results.',
        'You build in focused sprints, and they pay off.',
        'One intense stretch can change everything. You know that.',
      ],
      roast: [
        'One month of pure chaos, eleven months of recovery.',
        'You code like a deadline is always five minutes away.',
        'Zero to sixty, then a very long pit stop.',
      ],
    },
  },
  marathoner: {
    name: 'Marathoner',
    article: 'a',
    blurbs: {
      clean: [
        'Steady pace, long distance. You were active most of the year.',
        'No sprints needed. You kept going, week after week.',
        'Endurance is a skill, and you trained it all year.',
      ],
      roast: [
        'Active almost every day. Your graph is basically a green wall.',
        'You’re not on a streak. You just never stopped.',
        'Most days had a commit. Plenty of them, probably, a typo fix.',
      ],
    },
  },
  'commit-cannon': {
    name: 'Commit Cannon',
    article: 'a',
    blurbs: {
      clean: [
        'Huge output, all year long. You move mountains, one commit at a time.',
        'A truly massive year of contributions.',
        'Your contribution count is in a league of its own.',
      ],
      roast: [
        'Do you commit every keystroke? Asking for the git log.',
        'Your git history needs its own table of contents.',
        'Squash merges exist. Just saying.',
      ],
    },
  },
  'steady-shipper': {
    name: 'Steady Shipper',
    article: 'a',
    blurbs: {
      clean: [
        'No gimmicks, just steady progress. You ship, quietly and reliably.',
        'Balanced, dependable and always moving forward.',
        'A bit of everything, done well. The backbone of every project.',
      ],
      roast: [
        'Not a streak, not a sprint, not a spike. Remarkably unremarkable.',
        'Perfectly balanced. Suspiciously balanced.',
        'Your graph is the beige of contribution graphs. Reliable beige.',
      ],
    },
  },
  'quiet-builder': {
    name: 'Quiet Builder',
    article: 'a',
    blurbs: {
      // Low-activity users always get Clean copy; Roast mirrors it on purpose.
      clean: [
        'Some years are for building in private. Every big year starts here.',
        'A quiet year in public. The best work often starts out of sight.',
        'Small steps still count. Next year’s graph is a blank canvas.',
      ],
      roast: [
        'Some years are for building in private. Every big year starts here.',
        'A quiet year in public. The best work often starts out of sight.',
        'Small steps still count. Next year’s graph is a blank canvas.',
      ],
    },
  },
};

export function archetypeName(id: ArchetypeId): string {
  return ARCHETYPES[id].name;
}

/** `"a Weekend Warrior"` */
export function withArticle(id: ArchetypeId): string {
  const a = ARCHETYPES[id];
  return `${a.article} ${a.name}`;
}

/**
 * "Why this badge?" explainer: the formula inputs from `stats.archetype.signals`
 * against the thresholds, plus the runner-up when there is one. At most 160 code points.
 */
export function whyThisBadge(stats: WrappedStats): string {
  const s = stats.archetype.signals;
  const sig = (key: string, fallback: number) => s[key] ?? fallback;
  const t = stats.totals;
  const head = ((): string => {
    switch (stats.archetype.id) {
      case 'streak-machine':
        return `${aNumber(sig('longestStreak', stats.streaks.longest.length), '-day streak', true)}. The badge starts at ${TH.streakMachine.minStreak} days in a row.`;
      case 'weekend-warrior':
        return `${formatPercent(sig('weekendShare', stats.rhythm.weekendShare))} of your contributions landed on weekends. The bar is ${formatPercent(TH.weekendWarrior.minWeekendShare)}.`;
      case 'reviewer':
        return `${count(sig('reviews', t.reviews), 'review')} vs ${count(sig('pullRequests', t.pullRequests), 'pull request')} opened. Reviewing ${TH.reviewer.reviewToPrRatio}× more than you open earns it.`;
      case 'polyglot':
        return `${count(sig('distinctLanguages', stats.languages.distinctCount), 'language')} with a 5%+ share, and none above ${formatPercent(TH.polyglot.maxTopShare)}.`;
      case 'merge-machine':
        return `${count(sig('mergedPullRequests', t.mergedPullRequests), 'pull request')} merged. The bar is ${TH.mergeMachine.minMerged}.`;
      case 'sprinter': {
        const month = stats.calendar.peakMonth
          ? monthName(stats.calendar.peakMonth.month)
          : 'one month';
        return `${formatPercent(sig('peakMonthShare', stats.calendar.peakMonth?.share ?? 0))} of your year landed in ${month}. The bar is ${formatPercent(TH.sprinter.minPeakMonthShare)}.`;
      }
      case 'marathoner':
        return `Active on ${formatPercent(sig('activeDayRatio', t.activeDays / Math.max(1, t.elapsedDays)))} of days (${formatNumber(t.activeDays)} of ${formatNumber(t.elapsedDays)}). The bar is ${formatPercent(TH.marathoner.minActiveRatio)}.`;
      case 'commit-cannon':
        return `${count(sig('contributions', t.contributions), 'contribution')}. The bar is ${formatNumber(TH.commitCannon.minContributions)}.`;
      case 'steady-shipper':
        return 'No single pattern dominated: no long streak, spike or specialty. You shipped across the board.';
      case 'quiet-builder':
        return `Fewer than ${LOW_ACTIVITY_CONTRIBUTIONS} public contributions this year. Private work may be hidden.`;
    }
  })();
  const runnerUp = stats.archetype.runnerUp;
  return runnerUp ? `${head} Runner-up: ${ARCHETYPES[runnerUp].name}.` : head;
}
