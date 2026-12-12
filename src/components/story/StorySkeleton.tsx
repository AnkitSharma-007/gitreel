import { UI } from '@/core/copy';
import { cn } from '@/lib/cn';

/**
 * The story chrome before the first frame: the same stage box as `StoryPlayer`, holding
 * the Opener's black-to-gradient first frame, plus shimmering chrome placeholders.
 * Used by `app/[username]/loading.tsx` and as the Suspense fallback, so the story
 * appears without a pop.
 */
export function StorySkeleton({ label = UI.states.loading }: { label?: string }) {
  return (
    <div className="bg-ink-950 fixed inset-0 flex items-center justify-center overflow-hidden">
      <StageBackdrop />
      <div className={cn(STAGE_PORTRAIT, 'relative overflow-hidden')} aria-busy="true">
        <OpenerFirstFrame />
        <div className="absolute inset-x-0 top-0 flex flex-col gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="flex gap-1">
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i} className="bg-paper/20 block h-[3px] flex-1 rounded-full" />
            ))}
          </div>
          <div className="flex items-center gap-3">
            <span className="bg-paper/15 size-9 animate-pulse rounded-full motion-reduce:animate-none" />
            <span className="bg-paper/15 h-4 w-32 animate-pulse rounded motion-reduce:animate-none" />
          </div>
        </div>
        <p className="text-paper-64 absolute inset-x-0 bottom-[max(2rem,env(safe-area-inset-bottom))] text-center font-mono text-sm font-medium">
          {label}
        </p>
      </div>
    </div>
  );
}

/**
 * Stage size (plan §5.5 / §5.8): the largest 9:16 box that fits. Full-bleed on phones,
 * max 92 dvh tall from 640 px, framed like a device from 1024 px.
 */
export const STAGE_PORTRAIT =
  'aspect-[9/16] w-[min(100vw,calc(100dvh*9/16))] sm:w-[min(100vw,calc(92dvh*9/16))] ' +
  'lg:rounded-[2rem] lg:ring-1 lg:ring-ink-700 lg:shadow-2xl lg:shadow-black/60';

/** The desktop "Preview 16:9" stage (leaves 9rem for the chrome above and below it). */
export const STAGE_LANDSCAPE =
  'aspect-[16/9] w-[min(92vw,calc((92dvh-9rem)*16/9))] rounded-[1.25rem] ring-1 ring-ink-700 shadow-2xl shadow-black/60';

/** The Opener at t = 0 is near-black with the tone glow rising from the bottom. */
export function OpenerFirstFrame() {
  return (
    <div
      aria-hidden="true"
      className="bg-ink-950 absolute inset-0"
      style={{
        backgroundImage:
          'radial-gradient(120% 60% at 50% 115%, rgba(122,92,255,0.28), rgba(7,7,12,0) 70%)',
      }}
    />
  );
}

/** Blurred gradient fill around the stage (cheap CSS layer). */
export function StageBackdrop({
  from,
  to,
  layout = 'sides',
}: {
  from?: string;
  to?: string;
  /**
   * `sides`: glows beside the stage (desktop, landscape). `bands`: the stage spans the
   * width and the chrome sits above and below it, so one soft glow per band.
   */
  layout?: 'sides' | 'bands';
}) {
  const a = from ?? 'rgba(122,92,255,0.35)';
  const b = to ?? 'rgba(46,230,214,0.18)';
  const background =
    layout === 'bands'
      ? `radial-gradient(90% 14% at 50% 0%, ${a}, transparent 100%), radial-gradient(90% 14% at 50% 100%, ${b}, transparent 100%)`
      : `radial-gradient(60% 50% at 30% 20%, ${a}, transparent 70%), radial-gradient(60% 50% at 70% 85%, ${b}, transparent 70%)`;
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 blur-3xl transition-[background] duration-700 motion-reduce:transition-none',
        layout === 'bands' ? 'opacity-45' : 'opacity-70',
      )}
      style={{ background }}
    />
  );
}
