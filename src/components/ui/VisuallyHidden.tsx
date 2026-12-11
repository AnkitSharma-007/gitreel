import type { HTMLAttributes } from 'react';

/** Hidden visually, still read by screen readers. */
export function VisuallyHidden(props: HTMLAttributes<HTMLSpanElement>) {
  return <span {...props} className="sr-only" />;
}
