'use client';
/**
 * The export sheet's state (plan §5.6): a thin React binding over
 * `createExportController`, which holds the pure `exportReducer` and the side effects.
 *
 * Mount = `open()` (detect, warm the music, pre-render cards); unmount = `close()`
 * (cancel, revoke every object URL). Tone follows the story.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Tone, WrappedStats } from '@/core/types';
import {
  createExportController,
  type ExportClient,
  type ExportController,
} from '@/components/export/export-controller';
import type { ExportState } from '@/components/export/export-machine';

export function useExport(
  client: ExportClient,
  stats: WrappedStats,
  tone: Tone,
): { state: ExportState; controller: ExportController } {
  const [controller] = useState(() => createExportController(client, stats, tone));
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );

  useEffect(() => {
    controller.open();
    return () => controller.close();
  }, [controller]);

  useEffect(() => {
    controller.setSettings({ tone });
  }, [controller, tone]);

  return { state, controller };
}
