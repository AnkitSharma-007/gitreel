import { UI } from '@/core/copy';
import { FeaturedCard, type FeaturedCardData } from './FeaturedCard';

export function FeaturedProfiles({ cards }: { cards: readonly FeaturedCardData[] }) {
  if (cards.length === 0) return null;
  return (
    <section aria-labelledby="featured-title" className="flex flex-col gap-2.5">
      <h2
        id="featured-title"
        className="text-paper-64 font-mono text-sm font-medium tracking-[0.04em] uppercase"
      >
        {UI.landing.featuredTitle}
      </h2>
      <ul className="grid grid-cols-2 gap-2">
        {cards.map((c) => (
          <li key={c.login}>
            <FeaturedCard {...c} />
          </li>
        ))}
      </ul>
    </section>
  );
}
