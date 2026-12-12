/**
 * Clean tone: warm, celebratory scene copy (plan §3.4). Also the copy every
 * low-activity user gets, whatever tone they picked.
 *
 * Each commentary slot has 3 variants and branches on the data. Labels and data
 * readouts are single strings shared with Roast (`roast.ts` spreads these templates).
 */
import { ARCHETYPES, whyThisBadge } from './archetypes';
import {
  aNumber,
  CONFIG_LANGUAGES,
  count,
  type CopyContext,
  formatNumber,
  plural,
  type ToneTemplates,
} from './context';
import { PRIVATE_CONTRIBUTIONS } from './ui';

/** Data branches shared by both tones, so Clean and Roast always talk about the same thing. */
export const branch = {
  volume(ctx: CopyContext): 'zero' | 'low' | 'small' | 'medium' | 'large' {
    const t = ctx.n.contributions;
    if (t === 0) return 'zero';
    if (ctx.stats.flags.lowActivity) return 'low';
    if (t < 100) return 'small';
    if (t < 1000) return 'medium';
    return 'large';
  },
  heat(ctx: CopyContext): 'bursty' | 'consistent' | 'mixed' {
    if (ctx.peakMonth && ctx.peakMonth.share >= 0.3) return 'bursty';
    if (ctx.n.activeDays / Math.max(1, ctx.n.elapsedDays) >= 0.6) return 'consistent';
    return 'mixed';
  },
  rhythm(ctx: CopyContext): 'weekend' | 'long' | 'short' | 'weekday' | 'balanced' {
    if (ctx.stats.rhythm.weekendShare >= 0.35 && ctx.n.contributions >= 50) return 'weekend';
    if (ctx.n.longest >= 30) return 'long';
    if (ctx.n.longest <= 3) return 'short';
    if (ctx.weekendPct <= 10) return 'weekday';
    return 'balanced';
  },
  stack(ctx: CopyContext): 'none' | 'config' | 'polyglot' | 'focused' | 'mixed' {
    const top = ctx.topLanguage;
    if (!top) return 'none';
    if (CONFIG_LANGUAGES.has(ctx.stats.languages.top[0]?.name ?? '')) return 'config';
    if (ctx.n.languages >= 5) return 'polyglot';
    if (top.share >= 0.8 || !ctx.secondLanguage) return 'focused';
    return 'mixed';
  },
  impact(ctx: CopyContext): 'merger' | 'reviewer' | 'committer' {
    const { merged, reviews, pullRequests, commits } = ctx.n;
    if (reviews >= 25 && reviews >= 1.5 * Math.max(1, pullRequests)) return 'reviewer';
    if (merged >= 50 || (merged > 0 && merged >= commits)) return 'merger';
    return 'committer';
  },
};

const days = (n: number) => count(n, 'day');

export const CLEAN: ToneTemplates = {
  opener: (ctx) => ({
    kicker: [`Your ${ctx.year} on GitHub`, `${ctx.year}, in code`, `Here’s your ${ctx.year}`],
    handle: ctx.handle,
    counterLabel: plural(ctx.n.contributions, 'contribution'),
    yearLabel: ctx.yearLabel,
    caption: {
      zero: [
        'A fresh canvas, ready for you.',
        'Every graph starts empty.',
        'Nothing public yet, and that’s okay.',
      ],
      low: [
        'Every big year starts somewhere.',
        'Quiet, but not empty.',
        'Small steps still count.',
      ],
      small: ['A focused year.', 'Fewer squares, each one deliberate.', 'Quality over quantity.'],
      medium: [
        'Steady work, one square at a time.',
        'Small commits, big picture.',
        'That adds up to a real year.',
      ],
      large: [
        'That’s a lot of green squares.',
        'A year with serious momentum.',
        'Every single one of them counted.',
      ],
    }[branch.volume(ctx)],
  }),

  heatwave: (ctx) => {
    const pm = ctx.peakMonth;
    return {
      kicker: ['Your year in heat', 'The heat map', 'Where the heat was'],
      headline: `Active on ${formatNumber(ctx.n.activeDays)} of ${days(ctx.n.elapsedDays)}`,
      peakDay: ctx.peakDay
        ? `Peak day · ${ctx.peakDay.date} · ${count(ctx.peakDay.count, 'contribution')}`
        : 'No standout day yet',
      peakMonth: pm
        ? [`${pm.name} ran hottest`, `${pm.name} was your peak`, `Peak month: ${pm.name}`]
        : 'No peak month yet',
      caption: {
        bursty: [
          `${pm?.pct} of your year landed in ${pm?.name}.`,
          `${pm?.name} was a sprint: ${pm?.pct} of the year in one month.`,
          `When ${pm?.name} came, you showed up: ${pm?.pct} of your year.`,
        ],
        consistent: [
          `Active on ${ctx.activePct} of days. Consistency is a superpower.`,
          `${ctx.activePct} of your days had a contribution. That’s rhythm.`,
          `You showed up on ${ctx.activePct} of days. Steady wins.`,
        ],
        mixed: [
          'You found your rhythm across the year.',
          'Busy weeks, quiet weeks, all of them yours.',
          'Every square tells part of the story.',
        ],
      }[branch.heat(ctx)],
    };
  },

  streak: (ctx) => {
    const S = formatNumber(ctx.n.longest);
    const complete = ctx.stats.isYearComplete;
    const current =
      ctx.n.current > 0
        ? complete
          ? `Finished the year on ${aNumber(ctx.n.current, '-day run')}`
          : `Current streak: ${days(ctx.n.current)}`
        : complete
          ? 'Ended the year on a rest day'
          : 'No active streak right now';
    return {
      kicker: ['Longest streak', 'Your best run', 'Days in a row'],
      counterLabel: plural(ctx.n.longest, 'day in a row', 'days in a row'),
      range: ctx.longestRange ?? 'No streak yet',
      current,
      split: `${ctx.weekendPct}% weekends · ${ctx.weekdayPct}% weekdays`,
      roastLine: {
        weekend: [
          `${ctx.weekendPct}% of your contributions landed on weekends. Dedication looks good on you.`,
          `${ctx.weekendPct}% weekend work. You clearly love this stuff.`,
          `Weekends were ${ctx.weekendPct}% of your year. Passion projects count.`,
        ],
        long: [
          `${S} days straight. That’s real discipline.`,
          `${aNumber(ctx.n.longest, '-day run', true)}. Habits like that compound.`,
          `${S} days in a row. Momentum looks great on your graph.`,
        ],
        short: [
          'Short bursts, no burnout. Smart pacing.',
          'You work in sprints, not marathons.',
          'Short streaks, steady returns.',
        ],
        weekday: [
          `${ctx.weekdayPct}% on weekdays. Weekends are for recharging.`,
          'Weekdays for building, weekends for resting. Healthy balance.',
          `${ctx.weekdayPct}% weekday work. You keep a sustainable pace.`,
        ],
        balanced: [
          `${aNumber(ctx.n.longest, '-day best', true)}, with a healthy ${ctx.weekendPct}% on weekends.`,
          `Your best run hit ${days(ctx.n.longest)}. Nicely done.`,
          `Balanced: ${ctx.weekdayPct}% weekdays, ${ctx.weekendPct}% weekends.`,
        ],
      }[branch.rhythm(ctx)],
    };
  },

  stack: (ctx) => {
    const L = ctx.topLanguage?.name ?? '';
    const pct = ctx.topLanguage?.pct ?? '';
    const langs = formatNumber(ctx.n.languages);
    return {
      kicker: ['Your stack', 'What you wrote', 'Your languages'],
      headline: ctx.topLanguage
        ? [`Top language of ${ctx.year}`, `Your ${ctx.year} language`, 'Your most-written language']
        : 'No language data this year',
      topLanguage: ctx.topLanguage ? L : 'Language-agnostic',
      otherLabel: 'Other',
      caption: {
        none: [
          'Docs, configs or private repos: your work speaks for itself.',
          'No public languages to show, and that’s okay.',
          'Language-agnostic. The best tool is the one that works.',
        ],
        config: [
          `${L} at the top. Someone has to keep things running.`,
          `Infrastructure first: ${L} led the way.`,
          `${L} led your year. The glue matters.`,
        ],
        polyglot: [
          `${langs} languages. You speak fluent stack.`,
          `${langs} languages this year. That’s range.`,
          ctx.lastLanguage
            ? `From ${L} to ${ctx.lastLanguage}: ${langs} languages in all.`
            : `${langs} languages in all. That’s range.`,
        ],
        focused: [
          `${pct} ${L}. You know what you like.`,
          `Deep focus: ${pct} ${L}.`,
          `${L} all the way: ${pct} of your code.`,
        ],
        mixed: [
          `${L} led, with ${ctx.secondLanguage} close behind.`,
          `Mostly ${L}, with a bit of everything.`,
          `${L} first, but you kept your options open.`,
        ],
      }[branch.stack(ctx)],
    };
  },

  impact: (ctx) => {
    const repo = ctx.topRepo;
    return {
      kicker: ['Impact', 'What you shipped', 'Your output'],
      headline: {
        merger: [
          `${count(ctx.n.merged, 'pull request')} merged. That’s real impact.`,
          `${count(ctx.n.merged, 'merge')}. You ship.`,
          `${count(ctx.n.merged, 'pull request')} landed this year.`,
        ],
        reviewer: [
          `${count(ctx.n.reviews, 'review')}. Teams run on people like you.`,
          `You reviewed code ${formatNumber(ctx.n.reviews)} times. Generous.`,
          `${count(ctx.n.reviews, 'code review')}. Quality has a guardian.`,
        ],
        committer: [
          `${count(ctx.n.commits, 'commit')}, ${count(ctx.n.merged, 'merged PR')}, ${count(ctx.n.reviews, 'review')}.`,
          `${count(ctx.n.commits, 'commit')} shipped this year.`,
          `Commit by commit, it added up to ${formatNumber(ctx.n.commits)}.`,
        ],
      }[branch.impact(ctx)],
      commitsLabel: plural(ctx.n.commits, 'commit'),
      mergedLabel: plural(ctx.n.merged, 'PR merged', 'PRs merged'),
      reviewsLabel: plural(ctx.n.reviews, 'review'),
      issuesLabel: plural(ctx.n.issues, 'issue'),
      repoKicker: repo ? ['Top repo', 'Most-loved repo', 'Home base'] : 'Top repo',
      repoName: repo ? repo.name : 'No public repo this year',
      // The stars have their own counter on the card, so the caption doesn't repeat them.
      repoCaption: repo
        ? `${count(repo.commits, 'commit')} from you this year`
        : 'Your work lived in pull requests, reviews and issues.',
      starsLabel: plural(repo?.stars ?? 0, 'star'),
    };
  },

  archetype: (ctx) => {
    const a = ARCHETYPES[ctx.stats.archetype.id];
    return {
      kicker: ['Your dev archetype', 'You are…', 'This year, you were'],
      title: a.name,
      blurb: a.blurbs.clean,
      why: whyThisBadge(ctx.stats),
    };
  },

  finale: (ctx) => {
    const a = ARCHETYPES[ctx.stats.archetype.id];
    return {
      kicker: [`That was your ${ctx.year}`, `${ctx.year}, wrapped`, `Your ${ctx.year} in one card`],
      headline: ctx.displayName,
      yearLabel: ctx.yearLabel,
      totalLabel: plural(ctx.n.contributions, 'contribution'),
      streakLabel: 'day streak',
      languageLabel: 'top language',
      languageValue: ctx.topLanguage?.name ?? 'Language-agnostic',
      starsLabel: 'stars on top repo',
      archetypeName: a.name,
      signoff: ctx.stats.flags.lowActivity
        ? [
            'Every big year starts with a quiet one.',
            'Next year’s graph is a blank canvas.',
            'Small years count too.',
          ]
        : [
            'Here’s to an even bigger next year.',
            'Thanks for building in public.',
            'Same time next year?',
          ],
      watermark: `${ctx.siteHost}/${ctx.login}`,
      // The watermark under the card already carries the address.
      cta: [
        'Get yours. It’s free, no sign-in.',
        'Make your own in seconds.',
        'Your turn. It’s free.',
      ],
    };
  },

  quiet: (ctx) => {
    const hidden = ctx.stats.flags.privateContribsLikelyHidden;
    const [step1, step2, step3] = PRIVATE_CONTRIBUTIONS.steps;
    return {
      kicker: 'Quiet year?',
      headline: hidden
        ? [
            'Your graph might be hiding things.',
            'Private work doesn’t show by default.',
            'Some of your year may be private.',
          ]
        : [
            'A quiet year, and that’s okay.',
            'Some years are for planning.',
            'Quiet years count too.',
          ],
      body: hidden
        ? 'If most of your work happens in private repos, GitHub hides it from your public graph unless you opt in.'
        : 'Your private contributions are already counted. You can double-check the setting here.',
      step1,
      step2,
      step3,
      alt: PRIVATE_CONTRIBUTIONS.alt,
      footer: PRIVATE_CONTRIBUTIONS.refresh,
    };
  },
};
