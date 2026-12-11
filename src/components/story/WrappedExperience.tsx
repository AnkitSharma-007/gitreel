'use client';
/**
 * The `/[username]` client experience: tone state (URL-synced), the low-activity guide,
 * the story, and the export hook point.
 *
 * P15 mounts `<ExportSheet>` and `<InAppBrowserBanner>` here and wires
 * `onRequestExport` (see the marked block below).
 */
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import type { Tone, WrappedStats } from '@/core/types';
import { LowActivity } from '@/components/states/LowActivity';
import { StoryPlayer } from './StoryPlayer';
import { storyCopy, switchTone, toneFromSearch } from './story-model';

export function WrappedExperience({ stats }: { stats: WrappedStats }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [tone, setTone] = useState<Tone>(() => toneFromSearch(searchParams));
  const [showStory, setShowStory] = useState(!stats.flags.lowActivity);

  const copy = useMemo(() => storyCopy(stats, tone), [stats, tone]);

  const onToneChange = useCallback(
    (next: Tone) => {
      const change = switchTone(stats, window.location.search, next);
      setTone(change.tone);
      // Native history API: Next.js syncs `useSearchParams` without an RSC request.
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${change.search}${window.location.hash}`,
      );
    },
    [stats],
  );

  const onExit = useCallback(() => router.push('/'), [router]);

  // ── P15: export hook point ────────────────────────────────────────────
  // "Get video" calls `onRequestExport`. P15 sets `exportOpen` there, mounts
  // `<ExportSheet open={exportOpen} onClose={() => setExportOpen(false)} />` and
  // `<InAppBrowserBanner />` below the player. While `exportOpen` is true the story is
  // paused (`suspended`) and its gestures are off.
  const [exportOpen] = useState(false);
  const onRequestExport = useCallback(() => {
    if (process.env.NODE_ENV !== 'production') console.info('[gitreel] export requested (P15)');
  }, []);

  if (!showStory) {
    return <LowActivity stats={stats} onWatch={() => setShowStory(true)} />;
  }

  return (
    <StoryPlayer
      stats={stats}
      tone={tone}
      copy={copy}
      onToneChange={onToneChange}
      onExit={onExit}
      onRequestExport={onRequestExport}
      suspended={exportOpen}
    />
  );
}
