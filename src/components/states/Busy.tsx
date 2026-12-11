import { UI } from '@/core/copy';
import { ButtonLink } from '@/components/ui/Button';
import { StateLayout } from './StateLayout';

/** `FEATURED_ONLY` kill switch (P16): uncached lookups are paused. */
export function Busy() {
  const s = UI.states.busy;
  return (
    <StateLayout title={s.title} body={<p>{s.body}</p>}>
      <ButtonLink href="/" size="lg">
        {s.action}
      </ButtonLink>
    </StateLayout>
  );
}
