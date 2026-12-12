import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_NAME, TARGET_YEAR } from '@/config/app';
import type { WrappedStats } from '@/core/types';
import { createExportController, type ExportClient } from '@/components/export/export-controller';
import {
  downloadFileName,
  exportReducer,
  initialExportState,
} from '@/components/export/export-machine';
import { INSTANT_ABORT_MS, shareNow, shareOutcomeOf, type ShareNavigator } from '@/lib/share';
import {
  ExportError,
  type Capabilities,
  type ExportHandle,
  type ExportJob,
  type ExportProgress,
  type ExportResult,
} from '@/video/types';
import { fixtureStats } from '../copy/helpers';

const stats: WrappedStats = fixtureStats('fixture-polyglot');

const VIDEO_CAPS = {
  webcodecs: true,
  h264: { '9:16': [1], '16:9': [1] },
  exportPath: 'worker',
  shareFiles: true,
} as unknown as Capabilities;

function progress(p: number, sceneIndex = 0): ExportProgress {
  return {
    phase: p >= 1 ? 'finalizing' : 'encoding',
    progress: p,
    sceneIndex,
    sceneCount: 7,
    frame: Math.round(p * 840),
    frames: 840,
    attempt: 0,
  };
}

/** A fake `ExportClient`: each `startExport` returns a job the test drives by hand. */
function fakeClient(caps: Capabilities = VIDEO_CAPS) {
  const jobs: {
    job: ExportJob;
    emit(p: ExportProgress): void;
    resolve(r: ExportResult): void;
    reject(e: unknown): void;
    cancel: ReturnType<typeof vi.fn>;
  }[] = [];
  const client: ExportClient = {
    detectCapabilities: vi.fn(() => Promise.resolve(caps)),
    prefetchExportAudio: vi.fn(() => Promise.resolve(null)),
    startExport(job) {
      const listeners = new Set<(p: ExportProgress) => void>();
      let resolve!: (r: ExportResult) => void;
      let reject!: (e: unknown) => void;
      const result = new Promise<ExportResult>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      const cancel = vi.fn(() => reject(new ExportError('cancelled', 'cancelled')));
      const handle: ExportHandle = {
        progress$: {
          current: progress(0),
          subscribe(l) {
            listeners.add(l);
            return () => listeners.delete(l);
          },
        },
        result,
        cancel,
      };
      jobs.push({ job, emit: (p) => listeners.forEach((l) => l(p)), resolve, reject, cancel });
      return handle;
    },
    revokeExport: (r) => {
      if (r) URL.revokeObjectURL(r.url);
    },
    renderPngCards: vi.fn(() => Promise.resolve({ cards: [], ms: 1, tier: 'C' as const })),
    revokePngCards: vi.fn(),
  };
  return { client, jobs };
}

function resultFor(job: ExportJob): ExportResult {
  const file = new File([new Uint8Array(8)], downloadFileName(job.stats.profile.login, job.ratio), {
    type: 'video/mp4',
  });
  return { file, url: URL.createObjectURL(file), hasAudio: job.withAudio } as ExportResult;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

async function openVideo(caps?: Capabilities) {
  const fake = fakeClient(caps);
  const c = createExportController(fake.client, stats, 'clean');
  c.open();
  await flush();
  return { ...fake, c };
}

afterEach(() => vi.restoreAllMocks());

describe('export sheet state machine', () => {
  it('idle → progress → ready, with progress reaching 100%', async () => {
    const { c, jobs } = await openVideo();
    expect(c.getState().mode).toBe('video');
    expect(c.getState().video.kind).toBe('idle');

    c.generate();
    expect(c.getState().video.kind).toBe('progress');
    for (const p of [0.1, 0.5, 0.9, 1]) jobs[0]!.emit(progress(p, Math.floor(p * 6)));
    const v = c.getState().video;
    expect(v.kind === 'progress' && v.progress).toBe(1);

    jobs[0]!.resolve(resultFor(jobs[0]!.job));
    await flush();
    expect(c.getState().video.kind).toBe('ready');
  });

  it('builds the download filename from the year config', () => {
    const slug = APP_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    expect(downloadFileName('Fixture-Polyglot', '9:16')).toBe(
      `${slug}-${TARGET_YEAR}-fixture-polyglot-9x16.mp4`,
    );
    expect(downloadFileName('fixture-polyglot', '16:9')).toBe(
      `${slug}-${TARGET_YEAR}-fixture-polyglot-16x9.mp4`,
    );
  });

  it('switching ratio, tone or music revokes the previous URL and returns to pre-generate', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const { c, jobs } = await openVideo();
    const patches = [{ ratio: '16:9' as const }, { tone: 'roast' as const }, { withAudio: false }];
    for (const [i, patch] of patches.entries()) {
      c.generate();
      const r = resultFor(jobs[i]!.job);
      jobs[i]!.resolve(r);
      await flush();
      expect(c.getState().video.kind).toBe('ready');

      c.setSettings(patch);
      expect(revoke).toHaveBeenCalledWith(r.url);
      expect(c.getState().video.kind).toBe('idle');
      expect(c.getState().regenerate).toBe(true);
    }
  });

  it('Cancel calls the client cancel() and later progress events are ignored', async () => {
    const { c, jobs } = await openVideo();
    c.generate();
    jobs[0]!.emit(progress(0.3, 2));
    c.cancel();
    expect(jobs[0]!.cancel).toHaveBeenCalledTimes(1);
    expect(c.getState().video.kind).toBe('idle');

    const before = c.getState();
    jobs[0]!.emit(progress(0.6, 4));
    await flush();
    expect(c.getState()).toBe(before);
    // A stale event for an old job is ignored by the reducer too.
    expect(exportReducer(before, { type: 'progress', job: 1, progress: progress(0.8) })).toBe(
      before,
    );
  });

  it('selects PNG mode without WebCodecs or H.264', async () => {
    const noWebCodecs = { ...VIDEO_CAPS, webcodecs: false, exportPath: 'cards' } as Capabilities;
    const noH264 = { ...VIDEO_CAPS, h264: { '9:16': [], '16:9': [] } } as unknown as Capabilities;
    for (const caps of [noWebCodecs, noH264]) {
      const s = exportReducer(initialExportState('x', 'clean'), { type: 'capabilities', caps });
      expect(s.mode).toBe('cards');
    }
    const { c, client } = await openVideo(noWebCodecs);
    expect(c.getState().mode).toBe('cards');
    expect(client.renderPngCards).toHaveBeenCalledTimes(1);
  });
});

describe('share click handler', () => {
  it('calls navigator.share in the same tick, with nothing awaited before it', async () => {
    const order: string[] = [];
    const nav: ShareNavigator = {
      share: vi.fn(() => {
        order.push('share');
        return Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
      }),
    };
    const outcome = vi.fn((o: string) => order.push(o));
    const file = new File([new Uint8Array(1)], 'a.mp4', { type: 'video/mp4' });

    shareNow({ files: [file], title: 't', text: 'c' }, outcome, nav);
    order.push('handler returned');

    expect(order).toEqual(['share', 'handler returned']);
    await flush();
    expect(outcome).toHaveBeenCalledWith('blocked');
  });

  it('treats a failed share (Chrome rejects it with AbortError too) as blocked, not a cancel', () => {
    const abort = (message: string) => Object.assign(new Error(message), { name: 'AbortError' });
    // Android Chrome's internal failure: must offer Download, not be silently ignored.
    expect(shareOutcomeOf(abort('Share failed'), 2_000)).toBe('blocked');
    expect(
      shareOutcomeOf(abort('Internal error: could not connect to Web Share interface.'), 2_000),
    ).toBe('blocked');
    // A real dismissal (Chrome / Safari wording) after the sheet was up.
    expect(shareOutcomeOf(abort('Share canceled'), 2_000)).toBe('aborted');
    expect(shareOutcomeOf(abort('Abort due to cancellation of share.'), 2_000)).toBe('aborted');
    // A "cancel" before any sheet could have been shown is a failure too.
    expect(shareOutcomeOf(abort('Share canceled'), INSTANT_ABORT_MS - 1)).toBe('blocked');
  });
});
