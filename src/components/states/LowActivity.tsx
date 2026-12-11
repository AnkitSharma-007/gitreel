import { UI } from '@/core/copy';
import type { WrappedStats } from '@/core/types';
import { Button, ButtonLink } from '@/components/ui/Button';
import { StateLayout } from './StateLayout';

/**
 * Low-activity guide (Phase 4): how to show private contributions, then the 16 s story
 * on request. Users who already count private contributions get the gentler body.
 */
export function LowActivity({ stats, onWatch }: { stats: WrappedStats; onWatch(): void }) {
  const s = UI.states.lowActivity;
  const included = stats.flags.hasRestricted;
  return (
    <StateLayout
      title={s.title}
      body={
        <div className="flex flex-col gap-5">
          <p>{included ? s.bodyAlreadyIncluded : s.body}</p>
          {included ? null : (
            <div className="bg-ink-900/70 ring-ink-700 rounded-2xl p-5 ring-1">
              <h2 className="text-paper mb-3 text-base font-semibold">{s.stepsTitle}</h2>
              <ol className="text-paper flex list-decimal flex-col gap-2 pl-5 text-base">
                {s.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <p className="text-paper-64 mt-3 text-sm">{s.alt}</p>
              <p className="text-paper-64 mt-2 text-sm">{s.refresh}</p>
            </div>
          )}
        </div>
      }
    >
      <Button size="lg" onClick={onWatch}>
        {s.action}
      </Button>
      <ButtonLink href="/" size="lg" variant="secondary">
        {UI.states.notFound.action}
      </ButtonLink>
    </StateLayout>
  );
}
