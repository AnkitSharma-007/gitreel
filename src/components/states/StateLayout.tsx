import Link from 'next/link';
import type { ReactNode } from 'react';
import { APP_NAME } from '@/config/app';
import { GradientMesh } from '@/components/landing/GradientMesh';

/** The shared frame of every state page: wordmark, title, body, actions. */
export function StateLayout({
  title,
  body,
  children,
  eyebrow,
}: {
  title: string;
  body?: ReactNode;
  children?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <main className="relative isolate flex min-h-dvh flex-col px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <GradientMesh />
      <header>
        <Link
          href="/"
          className="font-display focus-visible:outline-cyan inline-flex min-h-11 items-center rounded-lg text-xl font-extrabold tracking-tight focus-visible:outline-2"
        >
          {APP_NAME}
        </Link>
      </header>
      <section
        aria-labelledby="state-title"
        className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6"
      >
        {eyebrow}
        <h1
          id="state-title"
          className="font-display text-[clamp(2.25rem,8vw,3.25rem)] leading-[1.02] font-extrabold tracking-tight [overflow-wrap:anywhere]"
        >
          {title}
        </h1>
        {body ? <div className="text-paper-64 text-lg font-medium">{body}</div> : null}
        {children ? <div className="flex flex-col gap-3 sm:flex-row">{children}</div> : null}
      </section>
    </main>
  );
}
