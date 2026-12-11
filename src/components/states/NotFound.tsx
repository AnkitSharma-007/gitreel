import type { Route } from 'next';
import { UI } from '@/core/copy';
import { ButtonLink } from '@/components/ui/Button';
import { StateLayout } from './StateLayout';

export function NotFound({ login, suggestion }: { login: string; suggestion: string | null }) {
  const s = UI.states.notFound;
  return (
    <StateLayout title={s.title(login)} body={<p>{s.body}</p>}>
      {suggestion ? (
        <ButtonLink href={`/${encodeURIComponent(suggestion)}` as Route} size="lg">
          {s.didYouMean(suggestion)}
        </ButtonLink>
      ) : null}
      <ButtonLink href="/" size="lg" variant={suggestion ? 'secondary' : 'primary'}>
        {s.action}
      </ButtonLink>
    </StateLayout>
  );
}
