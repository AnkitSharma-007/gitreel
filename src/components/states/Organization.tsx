import { UI } from '@/core/copy';
import { ButtonLink } from '@/components/ui/Button';
import { StateLayout } from './StateLayout';

export function Organization({ login }: { login: string }) {
  const s = UI.states.organization;
  return (
    <StateLayout title={s.title(login)} body={<p>{s.body}</p>}>
      <ButtonLink href="/" size="lg">
        {s.action}
      </ButtonLink>
    </StateLayout>
  );
}
