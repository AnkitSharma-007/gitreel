import { describe, expect, it } from 'vitest';

import { decideTier, type TierDecision, type WorkerCaps } from '@/render/tier';
import { canShareFiles, combineCapabilities, type CapabilityInputs } from '@/video/capabilities';

const FULL: WorkerCaps = { offscreenCanvas: true, webgl2: true, videoEncoder: true, fonts: true };
const NO_GL: WorkerCaps = { ...FULL, webgl2: false };
const ALL = { '9:16': [1, 2, 3, 4, 5, 6] as const, '16:9': [1, 2, 3, 4, 5, 6] as const };
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/159.0 Safari/537.36';

function decision(
  worker: WorkerCaps | null,
  extra: Partial<Parameters<typeof decideTier>[0]> = {},
) {
  return decideTier({
    mainWebgl2: true,
    offscreenCanvas: true,
    videoEncoder: true,
    worker,
    ...extra,
  });
}

function inputs(over: Partial<CapabilityInputs> = {}): CapabilityInputs {
  return {
    decision: decision(FULL),
    webcodecs: true,
    worker: FULL,
    h264: { '9:16': [...ALL['9:16']], '16:9': [...ALL['16:9']] },
    shareFiles: false,
    userAgent: UA,
    ...over,
  };
}

describe('combineCapabilities', () => {
  it('Tier A: worker export', () => {
    const c = combineCapabilities(inputs());
    expect(c).toMatchObject({
      tier: 'A',
      renderTier: 'A',
      exportPath: 'worker',
      workerGpu: true,
      webcodecs: true,
    });
    expect(c.inAppBrowser).toBeNull();
  });

  it('Tier B (no WebGL2 in the worker): main-thread export', () => {
    const c = combineCapabilities(inputs({ decision: decision(NO_GL), worker: NO_GL }));
    expect(c).toMatchObject({ tier: 'B', exportPath: 'main', workerGpu: false });
  });

  it('no WebCodecs on the page → cards (D), story tier kept', () => {
    const c = combineCapabilities(inputs({ webcodecs: false }));
    expect(c).toMatchObject({ tier: 'D', renderTier: 'A', exportPath: 'cards', webcodecs: false });
    expect(c.reasons.join(' ')).toMatch(/VideoEncoder/);
  });

  it('no encodable rung → cards (D)', () => {
    const c = combineCapabilities(inputs({ h264: { '9:16': [], '16:9': [] } }));
    expect(c).toMatchObject({ tier: 'D', exportPath: 'cards' });
    expect(c.reasons.join(' ')).toMatch(/H\.264/);
  });

  it('a stale "worker" memo with a failed fresh handshake → main thread', () => {
    const c = combineCapabilities(inputs({ worker: null }));
    expect(c).toMatchObject({ tier: 'A', exportPath: 'main', workerGpu: false });
  });

  it('Tier C exports in a worker that has OffscreenCanvas + VideoEncoder + fonts', () => {
    const d = decision(NO_GL, { mainWebgl2: false });
    expect(d.export).toBe('worker');
    expect(combineCapabilities(inputs({ decision: d, worker: NO_GL }))).toMatchObject({
      tier: 'C',
      exportPath: 'worker',
    });
  });

  it('a stale "cards" memo is recomputed when the page can encode', () => {
    const stale: TierDecision = { tier: 'D', render: 'A', export: 'cards', reasons: ['old'] };
    expect(combineCapabilities(inputs({ decision: stale }))).toMatchObject({
      tier: 'A',
      exportPath: 'worker',
    });
    expect(combineCapabilities(inputs({ decision: stale, worker: null }))).toMatchObject({
      exportPath: 'main',
    });
  });

  it('?tier=D keeps cards', () => {
    const d = decideTier(
      { mainWebgl2: true, offscreenCanvas: true, videoEncoder: true, worker: FULL },
      'D',
    );
    expect(combineCapabilities(inputs({ decision: d }))).toMatchObject({
      tier: 'D',
      exportPath: 'cards',
    });
  });

  it('detects in-app browsers from the UA', () => {
    const c = combineCapabilities(inputs({ userAgent: 'Mozilla/5.0 (iPhone) Instagram 300.0' }));
    expect(c.inAppBrowser).toBe('instagram');
  });
});

describe('canShareFiles', () => {
  it('asks navigator.canShare with an mp4 file', () => {
    const seen: unknown[] = [];
    const nav = {
      canShare: (d: ShareData) => {
        seen.push(d.files?.[0]?.type);
        return true;
      },
    } as unknown as Navigator;
    expect(canShareFiles(nav)).toBe(true);
    expect(seen).toEqual(['video/mp4']);
  });

  it('is false when absent, false or throwing', () => {
    expect(canShareFiles(undefined)).toBe(false);
    expect(canShareFiles({} as Navigator)).toBe(false);
    expect(canShareFiles({ canShare: () => false } as unknown as Navigator)).toBe(false);
    expect(
      canShareFiles({
        canShare: () => {
          throw new Error('no');
        },
      } as unknown as Navigator),
    ).toBe(false);
  });
});
