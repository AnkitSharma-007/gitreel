'use client';
import type { Route } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Chip } from '@/components/ui/Chip';
import { handle } from '@/lib/format';

export interface FeaturedCardData {
  login: string;
  blurb: string;
  /** Archetype display name, when the profile is in the cache. */
  archetype: string | null;
}

/** A featured profile. Pointer-down prefetches the story so one tap opens it fast. */
export function FeaturedCard({ login, blurb, archetype }: FeaturedCardData) {
  const router = useRouter();
  const href = `/${encodeURIComponent(login)}` as Route;
  return (
    <Link
      href={href}
      prefetch={false}
      onPointerDown={() => router.prefetch(href)}
      onFocus={() => router.prefetch(href)}
      className="bg-ink-900/70 ring-ink-700 hover:bg-ink-900 focus-visible:outline-cyan flex min-h-11 items-center gap-2.5 rounded-2xl p-2.5 ring-1 sm:gap-3 sm:p-3 backdrop-blur transition-colors focus-visible:outline-2 motion-reduce:transition-none"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- same-origin proxy, already sized */}
      <img
        src={`/api/avatar/${encodeURIComponent(login)}?s=96`}
        alt=""
        width={36}
        height={36}
        loading="lazy"
        decoding="async"
        className="bg-ink-700 size-9 shrink-0 rounded-full sm:size-11"
      />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-sm font-semibold sm:text-base">{handle(login)}</span>
          {archetype ? <Chip>{archetype}</Chip> : null}
        </span>
        <span className="text-paper-64 hidden truncate text-sm sm:block">{blurb}</span>
      </span>
    </Link>
  );
}
