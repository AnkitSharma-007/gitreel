import { APP_NAME, TARGET_YEAR } from '@/config/app';

/**
 * Placeholder landing (P01). P11 replaces it with the real Hero, UsernameForm and
 * FeaturedProfiles. The input is intentionally non-functional.
 */
export default function Home() {
  return (
    <main className="relative isolate flex min-h-dvh flex-col overflow-hidden px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="mesh-blob-a bg-ultraviolet/40 absolute -top-1/4 -left-1/4 h-[70vmax] w-[70vmax] rounded-full blur-[120px]" />
        <div className="mesh-blob-b bg-cyan/25 absolute -right-1/4 -bottom-1/4 h-[60vmax] w-[60vmax] rounded-full blur-[120px]" />
      </div>

      <header>
        <span className="font-display text-xl font-extrabold tracking-tight">{APP_NAME}</span>
      </header>

      <section className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-8">
        <div className="flex flex-col gap-4">
          <h1 className="font-display text-[clamp(3.5rem,11vw,4.5rem)] leading-[0.95] font-extrabold tracking-tight">
            Your {TARGET_YEAR}, in code.
          </h1>
          <p className="text-paper-64 text-lg font-medium">
            Your year on GitHub, turned into a short video you can share.
          </p>
        </div>

        <form className="flex flex-col gap-3" aria-label="Look up a GitHub profile">
          <label
            htmlFor="username"
            className="text-paper-64 font-mono text-sm font-medium tracking-[0.04em] uppercase"
          >
            GitHub username
          </label>
          <div className="border-ink-700 bg-ink-900 focus-within:border-ultraviolet flex items-center rounded-2xl border px-4 py-3 text-lg">
            <span className="text-paper-64 font-mono font-medium select-none">github.com/</span>
            <input
              id="username"
              name="username"
              type="text"
              placeholder="username"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="go"
              inputMode="text"
              className="placeholder:text-ink-700 min-w-0 flex-1 bg-transparent font-mono font-medium outline-none"
            />
          </div>
          <button
            type="button"
            disabled
            className="bg-paper text-ink-950 rounded-2xl px-6 py-4 text-lg font-semibold disabled:opacity-60"
          >
            Generate
          </button>
        </form>
      </section>

      <footer className="text-paper-64 font-mono text-xs font-medium">
        Not affiliated with GitHub · Open source (MIT) · No accounts, no tracking cookies
      </footer>
    </main>
  );
}
