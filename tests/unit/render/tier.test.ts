import { afterEach, describe, expect, it } from 'vitest';

import {
  decideTier,
  detectTier,
  downgradeSessionTier,
  resetTierMemo,
  TIER_STORAGE_KEY,
  type TierProbe,
  type WorkerCaps,
} from '@/render/tier';

const FULL_WORKER: WorkerCaps = {
  offscreenCanvas: true,
  webgl2: true,
  videoEncoder: true,
  fonts: true,
};
const base: TierProbe = {
  mainWebgl2: true,
  offscreenCanvas: true,
  videoEncoder: true,
  worker: FULL_WORKER,
};

describe('decideTier', () => {
  it('A: worker has OffscreenCanvas WebGL2, VideoEncoder and fonts', () => {
    expect(decideTier(base)).toMatchObject({ tier: 'A', render: 'A', export: 'worker' });
  });

  it('B: Safari 17 on Ventura (OffscreenCanvas but no WebGL2 in the worker)', () => {
    const d = decideTier({ ...base, worker: { ...FULL_WORKER, webgl2: false } });
    expect(d).toMatchObject({ tier: 'B', render: 'B', export: 'main' });
    expect(d.reasons.join()).toMatch(/WebGL2/);
  });

  it('C: no WebGL2 on the main thread', () => {
    expect(decideTier({ ...base, mainWebgl2: false })).toMatchObject({
      tier: 'C',
      render: 'C',
      export: 'worker',
    });
  });

  it('C: context lost twice', () => {
    expect(decideTier({ ...base, contextLosses: 2 })).toMatchObject({ tier: 'C', render: 'C' });
    expect(decideTier({ ...base, contextLosses: 1 }).tier).toBe('A');
  });

  it('D: C with no VideoEncoder anywhere', () => {
    expect(
      decideTier({ mainWebgl2: false, offscreenCanvas: false, videoEncoder: false, worker: null }),
    ).toMatchObject({
      tier: 'D',
      render: 'C',
      export: 'cards',
    });
  });

  it('applies overrides', () => {
    expect(decideTier(base, 'C')).toMatchObject({ tier: 'C', render: 'C', override: 'C' });
    expect(decideTier({ ...base, mainWebgl2: false }, 'A')).toMatchObject({
      tier: 'A',
      render: 'A',
      export: 'worker',
    });
    expect(decideTier(base, 'B')).toMatchObject({ tier: 'B', render: 'B', export: 'main' });
    expect(decideTier(base, 'D')).toMatchObject({ tier: 'D', render: 'A', export: 'cards' });
    expect(
      decideTier(
        { mainWebgl2: false, offscreenCanvas: false, videoEncoder: false, worker: null },
        'C',
      ),
    ).toMatchObject({
      tier: 'C',
      export: 'main',
    });
  });
});

function memStorage(seed: Record<string, string> = {}) {
  const data = { ...seed };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe('detectTier (session memo)', () => {
  afterEach(() => resetTierMemo());

  const probeMain = () => ({ mainWebgl2: true, offscreenCanvas: true, videoEncoder: true });

  it('downgradeSessionTier drops to C and persists', async () => {
    const storage = memStorage();
    await detectTier({ storage, probeMain });
    const d = await downgradeSessionTier('context lost twice', storage);
    expect(d).toMatchObject({ tier: 'C', render: 'C' });
    expect(d.reasons.at(-1)).toBe('context lost twice');
    expect(await detectTier({ storage, probeMain })).toBe(d);
    expect(JSON.parse(storage.data[TIER_STORAGE_KEY]!).render).toBe('C');
  });
});
