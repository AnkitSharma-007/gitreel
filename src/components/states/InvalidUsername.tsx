import type { Route } from 'next';
import { UI } from '@/core/copy';
import { ButtonLink } from '@/components/ui/Button';
import { StateLayout } from './StateLayout';

export function InvalidUsername({ suggestion }: { suggestion: string | null }) {
  const s = UI.states.invalidUsername;
  return (
    <StateLayout title={s.title} body={<p>{s.body}</p>}>
      {suggestion ? (
        <ButtonLink href={`/${encodeURIComponent(suggestion)}` as Route} size="lg">
          {UI.states.notFound.didYouMean(suggestion)}
        </ButtonLink>
      ) : null}
      <ButtonLink href="/" size="lg" variant={suggestion ? 'secondary' : 'primary'}>
        {s.action}
      </ButtonLink>
    </StateLayout>
  );
}
