/**
 * Roast tone (plan §3.4). Guardrails:
 * - jokes target activity patterns only (weekend commits, a 1-day streak, YAML on top);
 * - nothing about identity, appearance or employer, and no profanity (`BANNED_TERMS`,
 *   enforced by a unit test over every variant of every fixture);
 * - low-activity users never reach this file: `resolveCopy` forces Clean for them.
 *
 * Labels and data readouts come from `CLEAN`; only commentary is overridden.
 */
import { ARCHETYPES } from './archetypes';
import { branch, CLEAN } from './clean';
import { aNumber, count, formatNumber, type ToneTemplates } from './context';

/**
 * Words no rendered copy may contain (whole-word, case-insensitive). Grouped by
 * guardrail. Add to it freely; never remove an entry to make a joke pass.
 */
export const BANNED_TERMS = {
  profanity: [
    'damn',
    'hell',
    'crap',
    'shit',
    'fuck',
    'ass',
    'arse',
    'bitch',
    'bastard',
    'piss',
    'dick',
    'cock',
    'wtf',
    'stfu',
    'bloody',
    'sucks',
  ],
  insult: [
    'stupid',
    'idiot',
    'dumb',
    'moron',
    'loser',
    'lazy',
    'pathetic',
    'worthless',
    'useless',
    'failure',
    'clown',
  ],
  identity: [
    'gender',
    'race',
    'racial',
    'ethnic',
    'religion',
    'religious',
    'nationality',
    'accent',
    'gay',
    'lesbian',
    'trans',
    'disabled',
    'autistic',
    'girl',
    'boy',
    'guys',
    'old',
    'young',
    'boomer',
    'millennial',
    'age',
    'wife',
    'husband',
    'girlfriend',
    'boyfriend',
    'mom',
    'dad',
  ],
  // Not banned on purpose (they describe activity): "short" (streaks), "straight" (days).
  appearance: [
    'ugly',
    'fat',
    'skinny',
    'bald',
    'hair',
    'beard',
    'face',
    'weight',
    'nerd',
    'neckbeard',
  ],
  employer: [
    'boss',
    'manager',
    'employer',
    'company',
    'coworker',
    'coworkers',
    'colleague',
    'colleagues',
    'job',
    'fired',
    'salary',
    'paycheck',
    'promotion',
    'layoff',
    'layoffs',
    'hr',
  ],
} as const;

const ALL_BANNED: readonly string[] = Object.values(BANNED_TERMS).flat();
const BANNED_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(${ALL_BANNED.join('|')})(?![\\p{L}\\p{N}])`,
  'iu',
);

/** The first banned term found in `text` (whole word, case-insensitive), or `null`. */
export function findBannedTerm(text: string): string | null {
  return BANNED_RE.exec(text)?.[1]?.toLowerCase() ?? null;
}

export const ROAST: ToneTemplates = {
  opener: (ctx) => ({
    ...CLEAN.opener(ctx),
    kicker: [
      `Let’s talk about your ${ctx.year}`,
      `Your ${ctx.year}, reviewed`,
      `So, about ${ctx.year}…`,
    ],
    caption: {
      // zero/low never reach Roast; kept so the type stays total.
      zero: CLEAN.opener(ctx).caption,
      low: CLEAN.opener(ctx).caption,
      small: [
        'Quality over quantity, presumably.',
        'A minimalist approach to version control.',
        'Your graph is mostly negative space.',
      ],
      medium: [
        'Respectable. Not legendary, but respectable.',
        'Solid. Your graph has a pulse.',
        'Enough green to look busy from a distance.',
      ],
      large: [
        'Do you ever close the laptop?',
        'Your keyboard would like a word.',
        'Green squares as far as the eye can see. Touch grass?',
      ],
    }[branch.volume(ctx)],
  }),

  heatwave: (ctx) => {
    const pm = ctx.peakMonth;
    return {
      ...CLEAN.heatwave(ctx),
      caption: {
        bursty: [
          `${pm?.pct} of the year in ${pm?.name}. The other months send their regards.`,
          `${pm?.name} did all the work. ${pm?.pct} of it, to be exact.`,
          `${pm?.pct} in ${pm?.name}. Deadline-driven development?`,
        ],
        consistent: [
          `Active on ${ctx.activePct} of days. Rest days are allowed, you know.`,
          `${ctx.activePct} of days active. Your graph forgot what grey looks like.`,
          `Green ${ctx.activePct} of the time. Even the calendar needs a nap.`,
        ],
        mixed: [
          'Some weeks on fire, some weeks on vacation.',
          'Your graph has more gaps than a first draft.',
          'A heat map with plenty of room to grow.',
        ],
      }[branch.heat(ctx)],
    };
  },

  streak: (ctx) => {
    const S = formatNumber(ctx.n.longest);
    return {
      ...CLEAN.streak(ctx),
      roastLine: {
        weekend: [
          `${ctx.weekendPct}% weekend commits. Your couch has filed a missing persons report.`,
          `${ctx.weekendPct}% on weekends. Saturday called; it wants its plans back.`,
          `${ctx.weekendPct}% weekend contributions. Brunch misses you.`,
        ],
        long: [
          `${S} days in a row. Is your laptop okay?`,
          `${aNumber(ctx.n.longest, '-day streak', true)}. Rest is a feature, not a bug.`,
          `${S} days straight. Your graph has never heard of a day off.`,
        ],
        short: [
          `Longest streak: ${count(ctx.n.longest, 'day')}. Commitment issues, but only in git.`,
          `A best streak of ${count(ctx.n.longest, 'day')}. Blink and you’ll miss it.`,
          `${count(ctx.n.longest, 'day')} in a row. A streak, technically.`,
        ],
        weekday: [
          `${ctx.weekdayPct}% weekdays. Your git log keeps office hours.`,
          'Weekends untouched. Your commits clock out on Friday.',
          `${ctx.weekdayPct}% weekdays. Weekends are sacred, apparently.`,
        ],
        balanced: [
          `${S} days at best. Respectable, if unspectacular.`,
          `Peak streak: ${S} days. The bar was right there.`,
          `${S} days in a row, then life happened.`,
        ],
      }[branch.rhythm(ctx)],
    };
  },

  stack: (ctx) => {
    const L = ctx.topLanguage?.name ?? '';
    const pct = ctx.topLanguage?.pct ?? '';
    const langs = formatNumber(ctx.n.languages);
    return {
      ...CLEAN.stack(ctx),
      caption: {
        none: [
          'No languages detected. Are you coding in Markdown?',
          'Language: unknown. Mysterious.',
          'Zero languages on record. Bold strategy.',
        ],
        config: [
          `Top language: ${L}. Is that even programming?`,
          `${L} at number one. Indentation is your passion.`,
          `${L} on top. You’re basically a config whisperer.`,
        ],
        polyglot: [
          `${langs} languages. Commitment issues, but make it syntax.`,
          `${langs} languages and still no favorite.`,
          `${langs} languages. Your editor needs a vacation.`,
        ],
        focused: [
          `${pct} ${L}. Ever heard of other languages?`,
          `${pct} ${L}. Loyal to a fault.`,
          `${pct} ${L}. Other languages have stopped calling.`,
        ],
        mixed: [
          `${L} first. The others were just visiting.`,
          `Mostly ${L}, with a side of indecision.`,
          `${L} on top, the rest on rotation.`,
        ],
      }[branch.stack(ctx)],
    };
  },

  impact: (ctx) => ({
    ...CLEAN.impact(ctx),
    headline: {
      merger: [
        `${count(ctx.n.merged, 'merged PR')}. The merge button fears you.`,
        `${count(ctx.n.merged, 'merge')}. Did you read them all first?`,
        `${count(ctx.n.merged, 'PR')} merged. Somebody approved all of those.`,
      ],
      reviewer: [
        `${count(ctx.n.reviews, 'review')}. You leave more comments than code.`,
        `${count(ctx.n.reviews, 'review')}. Nitpicking is a love language.`,
        `${count(ctx.n.reviews, 'review')}. Your favorite word is “nit”.`,
      ],
      committer: [
        `${count(ctx.n.commits, 'commit')}. Squash merging is an option, you know.`,
        `${count(ctx.n.commits, 'commit')}. Your git log needs a table of contents.`,
        `${count(ctx.n.commits, 'commit')}. Tiny ones, presumably.`,
      ],
    }[branch.impact(ctx)],
  }),

  archetype: (ctx) => ({
    ...CLEAN.archetype(ctx),
    kicker: ['Your official diagnosis', 'The verdict is in', 'You, in one badge'],
    blurb: ARCHETYPES[ctx.stats.archetype.id].blurbs.roast,
  }),

  finale: (ctx) => ({
    ...CLEAN.finale(ctx),
    kicker: [
      `That was ${ctx.year}. Somehow.`,
      `${ctx.year}: survived`,
      `Case closed on ${ctx.year}`,
    ],
    signoff: [
      'Same time next year? Try to sleep in between.',
      'You survived. Your graph barely did.',
      'Go outside. Then come back and do it all again.',
    ],
    // The watermark under the card already carries the address.
    cta: [
      'Your turn to get roasted.',
      'Think you did better? Prove it.',
      'Roast yours. It’s free.',
    ],
  }),

  // Low-activity only, which is always Clean.
  quiet: CLEAN.quiet,
};
