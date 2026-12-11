import { Busy } from './Busy';
import { InvalidUsername } from './InvalidUsername';
import { NotFound } from './NotFound';
import { Organization } from './Organization';
import type { StateOutcome } from './outcome';
import { RateLimited } from './RateLimited';
import { UpstreamError } from './UpstreamError';

/** The state page for an outcome. `onRetry` is only used by the transient states. */
export function StateView({ outcome, onRetry }: { outcome: StateOutcome; onRetry?(): void }) {
  switch (outcome.kind) {
    case 'invalid-username':
      return <InvalidUsername suggestion={outcome.suggestion} />;
    case 'not-found':
      return <NotFound login={outcome.login} suggestion={outcome.suggestion} />;
    case 'organization':
      return <Organization login={outcome.login} />;
    case 'rate-limited':
      return <RateLimited retryAfter={outcome.retryAfter} onRetry={onRetry} />;
    case 'upstream-error':
      return <UpstreamError onRetry={onRetry} />;
    case 'busy':
      return <Busy />;
  }
}
