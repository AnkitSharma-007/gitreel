/**
 * The real `ExportClient`: P12's export engine. This module is only reached through the
 * lazily loaded `ExportSheet`, so the story's first-load JS doesn't grow.
 */
import {
  detectCapabilities,
  prefetchExportAudio,
  revokeExport,
  startExport,
} from '@/video/export-client';
import { renderPngCards, revokePngCards } from '@/video/png-fallback';
import type { ExportClient } from './export-controller';

const search = () => (typeof location === 'undefined' ? '' : location.search);

export const exportClient: ExportClient = {
  detectCapabilities: () => detectCapabilities({ search: search() }),
  prefetchExportAudio,
  startExport: (job) => startExport(job),
  revokeExport,
  renderPngCards: (job, opts) => renderPngCards(job, { signal: opts?.signal }),
  revokePngCards,
};
