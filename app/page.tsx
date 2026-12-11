import { APP_NAME, TARGET_YEAR } from '@/config/app';
import { yearStatus } from '@/config/year';
import { featuredCards } from '@/components/landing/featured-data';
import { FeaturedProfiles } from '@/components/landing/FeaturedProfiles';
import { Footer } from '@/components/landing/Footer';
import { GradientMesh } from '@/components/landing/GradientMesh';
import { Hero } from '@/components/landing/Hero';
import { UsernameForm } from '@/components/landing/UsernameForm';

/**
 * Landing (plan §5.7). Statically rendered and refreshed hourly (ISR), which keeps the
 * year status and the cached archetype chips current without a request-time render.
 */
export const revalidate = 3600;

export default async function Home() {
  const status = yearStatus(new Date());
  const cards = status === 'upcoming' ? [] : await featuredCards();

  return (
    <main className="relative isolate flex min-h-dvh flex-col overflow-hidden px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <GradientMesh />

      <header>
        <span className="font-display text-xl font-extrabold tracking-tight">{APP_NAME}</span>
      </header>

      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 py-6 sm:gap-8 sm:py-8 [@media(max-height:700px)]:gap-4 [@media(max-height:700px)]:py-3">
        <Hero year={TARGET_YEAR} status={status} />
        {status === 'upcoming' ? null : <UsernameForm />}
        <FeaturedProfiles cards={cards} />
      </div>

      <Footer />
    </main>
  );
}
