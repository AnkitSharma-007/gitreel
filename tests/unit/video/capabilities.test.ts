import { describe, expect, it } from 'vitest';

import { decideTier, type WorkerCaps } from '@/render/tier';
import { combineCapabilities, type CapabilityInputs } from '@/video/capabilities';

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
});
