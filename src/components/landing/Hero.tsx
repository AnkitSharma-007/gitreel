import { UI } from '@/core/copy';
import type { YearStatus } from '@/config/year';

/** Headline (plan §5.7): "Your {year}, in code." plus "so far" while the year runs. */
export function Hero({ year, status }: { year: number; status: YearStatus }) {
  const s = UI.landing;
  if (status === 'upcoming') {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="font-display text-[clamp(3rem,10vw,4.5rem)] leading-[0.95] font-extrabold tracking-tight">
          {s.upcoming(year)}
        </h1>
        <p className="text-paper-64 text-lg font-medium">{s.upcomingBody}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-[clamp(3rem,13vw,4.5rem)] leading-[0.95] [@media(max-height:700px)]:text-[2.75rem] font-extrabold tracking-tight">
        {s.headline(year)}
        {status === 'in-progress' ? (
          <>
            {' '}
            <span className="bg-volt text-ink-950 relative -top-[0.35em] inline-block rounded-full px-3 py-1 align-middle font-mono text-base font-medium tracking-normal">
              {s.soFarSuffix}
            </span>
          </>
        ) : null}
      </h1>
      <p className="text-paper-64 text-base font-medium sm:text-lg">{s.subhead}</p>
    </div>
  );
}
