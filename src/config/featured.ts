/**
 * Featured profiles on the landing page, kept warm by the daily cron.
 *
 * TODO(Q2): placeholder handles. Replace with the owner's final picks before launch,
 * and refresh them each year (docs/NEW_YEAR.md).
 */
export interface FeaturedProfile {
  /** GitHub login (case-insensitive). */
  login: string;
  /** Short display blurb shown on the card. */
  blurb: string;
}

export const FEATURED_PROFILES: readonly FeaturedProfile[] = Object.freeze([
  { login: 'torvalds', blurb: 'Kernel, Git, and a lot of email.' },
  { login: 'gaearon', blurb: 'React internals, explained.' },
  { login: 'sindresorhus', blurb: 'A thousand tiny packages.' },
  { login: 'yyx990803', blurb: 'Vue and Vite, from the source.' },
]);
