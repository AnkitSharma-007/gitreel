'use client';
/**
 * The `/[username]` client experience: tone state (URL-synced), the low-activity guide,
 * the story, the export sheet (P15) and the in-app-browser banner (P15).
 */
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import type { Tone, WrappedStats } from '@/core/types';
import { LowActivity } from '@/components/states/LowActivity';
import { InAppBrowserBanner } from '@/components/ui/InAppBrowserBanner';
import { StoryPlayer } from './StoryPlayer';
import { storyCopy, switchTone, toneFromSearch } from './story-model';

// P15: the sheet (and the export engine behind it) loads on the first "Get video".
const ExportSheet = dynamic(
  () => import('@/components/export/ExportSheet').then((m) => m.ExportSheet),
  { ssr: false },
);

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

  // ── P15: export sheet ─────────────────────────────────────────────────
  // While `exportOpen` is true the story is paused (`suspended`) and its gestures are off.
  const [exportOpen, setExportOpen] = useState(false);
  const onRequestExport = useCallback(() => setExportOpen(true), []);
  const onCloseExport = useCallback(() => setExportOpen(false), []);

  if (!showStory) {
    return (
      <>
        <LowActivity stats={stats} onWatch={() => setShowStory(true)} />
        <InAppBrowserBanner />
      </>
    );
  }

  return (
    <>
      <StoryPlayer
        stats={stats}
        tone={tone}
        copy={copy}
        onToneChange={onToneChange}
        onExit={onExit}
        onRequestExport={onRequestExport}
        suspended={exportOpen}
      />
      {exportOpen ? <ExportSheet stats={stats} tone={tone} onClose={onCloseExport} /> : null}
      <InAppBrowserBanner />
    </>
  );
}
