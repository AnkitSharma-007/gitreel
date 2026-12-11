import { cn } from '@/lib/cn';

/**
 * CSS-only animated gradient mesh (plan §5.7): two blurred radial blobs drifting with
 * `transform` keyframes (`mesh-blob-a/b` in app/globals.css), paused under reduced
 * motion. Zero JavaScript.
 */
export function GradientMesh({ tone = 'clean' }: { tone?: 'clean' | 'roast' }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div
        className={cn(
          'mesh-blob-a absolute -top-1/4 -left-1/4 h-[70vmax] w-[70vmax] rounded-full blur-[120px]',
          tone === 'roast' ? 'bg-magenta/35' : 'bg-ultraviolet/40',
        )}
      />
      <div
        className={cn(
          'mesh-blob-b absolute -right-1/4 -bottom-1/4 h-[60vmax] w-[60vmax] rounded-full blur-[120px]',
          tone === 'roast' ? 'bg-ember/25' : 'bg-cyan/25',
        )}
      />
    </div>
  );
}
