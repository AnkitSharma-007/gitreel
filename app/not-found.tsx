import { UI } from '@/core/copy';
import { StateLayout } from '@/components/states/StateLayout';
import { ButtonLink } from '@/components/ui/Button';

export default function NotFoundPage() {
  const s = UI.states.pageNotFound;
  return (
    <StateLayout title={s.title} body={<p>{s.body}</p>}>
      <ButtonLink href="/" size="lg">
        {s.action}
      </ButtonLink>
    </StateLayout>
  );
}
