import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'bg-ink-700/70 text-paper inline-flex items-center rounded-full px-2.5 py-1 font-mono text-xs font-medium tracking-[0.02em]',
        className,
      )}
    >
      {children}
    </span>
  );
}
