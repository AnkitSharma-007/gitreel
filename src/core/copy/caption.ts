/**
 * Tone-aware share caption (plan §5.6), e.g.
 * `My {year} on GitHub: 1,284 contributions, a 41-day streak, and apparently I'm a
 * Weekend Warrior. Get yours → {siteHost}/octocat #{APP_NAME}{year}`.
 *
 * Always ≤ `CAPTION_MAX_LENGTH` (280) code points: when a variant is too long (very
 * long site host), it falls back to a short form, then truncates the prose part.
 */
import { withArticle } from './archetypes';
import { aNumber, count, hashtag, textLength, truncate } from './context';
import { variantIndex, variantSeed } from './hash';
import { CAPTION_MAX_LENGTH, type CaptionInput } from './types';

export function buildCaption(input: CaptionInput): string {
  const { stats, year } = input;
  const low = stats.flags.lowActivity;
  const tone = low ? 'clean' : input.tone;
  const link = `${input.siteHost}/${stats.profile.login}`;
  const tag = hashtag(input.appName, year);
  const T = count(stats.totals.contributions, 'contribution');
  const S = stats.streaks.longest.length;
  const streak = S > 0 ? aNumber(S, '-day streak') : null;
  const badge = withArticle(stats.archetype.id);
  const name = badge.replace(/^an? /, '');

  const variants: readonly string[] = low
    ? [
        `My ${year} on GitHub was a quiet one, and that’s okay. Every big year starts somewhere. Get yours → ${link} ${tag}`,
        `A quiet ${year} on GitHub for me: ${T}. Next year’s graph is a blank canvas. Get yours → ${link} ${tag}`,
        `My ${year} on GitHub, wrapped: small steps still count. Get yours → ${link} ${tag}`,
      ]
    : tone === 'clean'
      ? [
          `My ${year} on GitHub: ${T}, ${streak ? `${streak}, ` : ''}and apparently I’m ${badge}. Get yours → ${link} ${tag}`,
          `${year} on GitHub, wrapped: ${T}${streak ? ` and ${streak}` : ''}. I’m ${badge}. Get yours → ${link} ${tag}`,
          `I made ${T} on GitHub in ${year} and earned the ${name} badge. Make yours → ${link} ${tag}`,
        ]
      : [
          `My ${year} on GitHub, roasted: ${T}, ${streak ? `${streak}, ` : ''}and ${badge} badge I’ll never live down. Get roasted → ${link} ${tag}`,
          `My ${year} on GitHub, no filter: ${T}${streak ? ` and ${streak}` : ''}. Verdict: ${name}. Your turn → ${link} ${tag}`,
          `${T} in ${year} and the internet calls me ${badge}. Roast yours → ${link} ${tag}`,
        ];

  const caption =
    variants[variantIndex(variantSeed(stats.profile.login, 'caption', tone), variants.length)]!;
  if (textLength(caption) <= CAPTION_MAX_LENGTH) return caption;

  const tail = ` → ${link} ${tag}`;
  const short = `My ${year} on GitHub: ${T}. Get yours${tail}`;
  if (textLength(short) <= CAPTION_MAX_LENGTH) return short;
  return truncate(short, CAPTION_MAX_LENGTH);
}
