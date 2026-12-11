import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  answerTierProbe,
  BENCHMARK_P95_BUDGET_MS,
  decideTier,
  detectTier,
  downgradeSessionTier,
  parseTierOverride,
  percentile,
  probeWorker,
  resetTierMemo,
  runMicroBenchmark,
  TIER_PROBE,
  TIER_STORAGE_KEY,
  workerCapabilities,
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

  it('A within the benchmark budget', () => {
    expect(decideTier({ ...base, benchmarkP95Ms: BENCHMARK_P95_BUDGET_MS })).toMatchObject({
      tier: 'A',
    });
  });

  it('B: Safari 17 on Ventura (OffscreenCanvas but no WebGL2 in the worker)', () => {
    const d = decideTier({ ...base, worker: { ...FULL_WORKER, webgl2: false } });
    expect(d).toMatchObject({ tier: 'B', render: 'B', export: 'main' });
    expect(d.reasons.join()).toMatch(/WebGL2/);
  });

  it.each([
    ['no VideoEncoder in the worker', { videoEncoder: false }, /VideoEncoder/],
    ['no self.fonts', { fonts: false }, /self\.fonts/],
    ['no OffscreenCanvas in the worker', { offscreenCanvas: false }, /OffscreenCanvas/],
  ])('B: %s', (_n, patch, reason) => {
    const d = decideTier({ ...base, worker: { ...FULL_WORKER, ...patch } });
    expect(d.tier).toBe('B');
    expect(d.reasons.join()).toMatch(reason);
  });

  it('B: no worker handshake', () => {
    expect(decideTier({ ...base, worker: null })).toMatchObject({
      tier: 'B',
      export: 'main',
      reasons: ['no worker handshake'],
    });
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

  it('C: benchmark misses its budget', () => {
    const d = decideTier({ ...base, benchmarkP95Ms: 30 });
    expect(d).toMatchObject({ tier: 'C', render: 'C' });
    expect(d.reasons[0]).toMatch(/30\.0 ms > 24 ms/);
  });

  it('C exports on the main thread when the worker cannot', () => {
    expect(decideTier({ ...base, mainWebgl2: false, worker: null })).toMatchObject({
      tier: 'C',
      export: 'main',
    });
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

  it('D: B without a main-thread VideoEncoder keeps the GPU story', () => {
    expect(decideTier({ ...base, videoEncoder: false, worker: null })).toMatchObject({
      tier: 'D',
      render: 'B',
      export: 'cards',
    });
  });

  it('D: no encodable H.264 rung (keeps the A story)', () => {
    const d = decideTier({ ...base, h264: false });
    expect(d).toMatchObject({ tier: 'D', render: 'A', export: 'cards' });
    expect(d.reasons).toContain('no encodable H.264 rung');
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

describe('parseTierOverride', () => {
  it.each([
    ['?tier=A', 'A'],
    ['?tier=b', 'B'],
    ['tier=C', 'C'],
    ['?tier=d', 'D'],
    ['?tier=lite', 'C'],
    ['?tier=full', 'A'],
    ['?tier=cards', 'D'],
    ['?tier=nope', null],
    ['?x=1', null],
    ['', null],
  ])('%s → %s', (search, want) => {
    expect(parseTierOverride(search)).toBe(want);
  });

  it('accepts URLSearchParams and nullish', () => {
    expect(parseTierOverride(new URLSearchParams('tier=lite'))).toBe('C');
    expect(parseTierOverride(null)).toBeNull();
    expect(parseTierOverride(undefined)).toBeNull();
  });
});

class FakeWorker {
  listeners: Record<string, ((ev: { data?: unknown }) => void)[]> = {};
  terminated = false;
  constructor(
    private readonly reply: 'caps' | 'error' | 'silent' | 'throw',
    private readonly caps = FULL_WORKER,
  ) {}
  addEventListener(type: string, fn: (ev: { data?: unknown }) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  removeEventListener(type: string, fn: (ev: { data?: unknown }) => void) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn);
  }
  postMessage(msg: unknown) {
    if (this.reply === 'throw') throw new Error('clone failed');
    queueMicrotask(() => {
      if (this.reply === 'caps') {
        this.listeners.message?.forEach((f) => f({ data: { type: 'other' } }));
        answerTierProbe(msg, (m) => this.listeners.message?.forEach((f) => f({ data: m })));
      }
      if (this.reply === 'error') this.listeners.error?.forEach((f) => f({}));
    });
  }
  terminate() {
    this.terminated = true;
  }
}

describe('worker handshake', () => {
  it('answerTierProbe answers only the probe message', () => {
    const post = vi.fn();
    expect(answerTierProbe({ type: 'render' }, post)).toBe(false);
    expect(answerTierProbe(null, post)).toBe(false);
    expect(answerTierProbe({ type: TIER_PROBE }, post)).toBe(true);
    expect(post).toHaveBeenCalledWith({ type: TIER_PROBE, caps: workerCapabilities() });
  });

  it('workerCapabilities in Node reports nothing usable', () => {
    expect(workerCapabilities()).toEqual({
      offscreenCanvas: false,
      webgl2: false,
      videoEncoder: false,
      fonts: false,
    });
  });

  it('probeWorker resolves the caps', async () => {
    await expect(probeWorker(new FakeWorker('caps') as unknown as Worker)).resolves.toEqual(
      workerCapabilities(),
    );
  });

  it('probeWorker resolves null on error, throw and timeout', async () => {
    await expect(probeWorker(new FakeWorker('error') as unknown as Worker)).resolves.toBeNull();
    await expect(probeWorker(new FakeWorker('throw') as unknown as Worker)).resolves.toBeNull();
    vi.useFakeTimers();
    try {
      const p = probeWorker(new FakeWorker('silent') as unknown as Worker, 100);
      vi.advanceTimersByTime(101);
      await expect(p).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('benchmark', () => {
  it('percentile is nearest-rank', () => {
    expect(percentile([], 0.95)).toBe(0);
    expect(percentile([5, 1, 3], 0.5)).toBe(3);
    expect(
      percentile(
        Array.from({ length: 30 }, (_, i) => i + 1),
        0.95,
      ),
    ).toBe(29);
  });

  it('runMicroBenchmark times 30 frames with the injected clock', () => {
    let clock = 0;
    const frames: number[] = [];
    const p95 = runMicroBenchmark(
      (i) => {
        frames.push(i);
        clock += i === 29 ? 100 : 10;
      },
      () => clock,
    );
    expect(frames).toHaveLength(30);
    expect(p95).toBe(10);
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

  it('probes once, stores the decision, and terminates the probe worker', async () => {
    const storage = memStorage();
    const worker = new FakeWorker('caps');
    const createWorker = vi.fn(() => worker as unknown as Worker);
    // Node: the fake worker reports Node caps (no GPU) → B.
    const d1 = await detectTier({ storage, probeMain, createWorker });
    const d2 = await detectTier({ storage, probeMain, createWorker });
    expect(d1.tier).toBe('B');
    expect(d2).toBe(d1);
    expect(createWorker).toHaveBeenCalledTimes(1);
    expect(worker.terminated).toBe(true);
    expect(JSON.parse(storage.data[TIER_STORAGE_KEY]!).tier).toBe('B');
  });

  it('reuses a stored decision without probing', async () => {
    const stored = { tier: 'A', render: 'A', export: 'worker', reasons: ['stored'] };
    const probe = vi.fn(probeMain);
    const d = await detectTier({
      storage: memStorage({ [TIER_STORAGE_KEY]: JSON.stringify(stored) }),
      probeMain: probe,
    });
    expect(d).toEqual(stored);
    expect(probe).not.toHaveBeenCalled();
  });

  it('ignores a corrupt stored value', async () => {
    const d = await detectTier({ storage: memStorage({ [TIER_STORAGE_KEY]: '{oops' }), probeMain });
    expect(d.tier).toBe('B');
  });

  it('applies ?tier= on top without storing it', async () => {
    const storage = memStorage();
    const d = await detectTier({ storage, probeMain, search: '?tier=lite' });
    expect(d).toMatchObject({ tier: 'C', override: 'C' });
    expect(JSON.parse(storage.data[TIER_STORAGE_KEY]!).tier).toBe('B');
  });

  it('runs the benchmark and h264 probes', async () => {
    const d = await detectTier({
      storage: null,
      probeMain,
      benchmark: () => 40,
      h264: () => false,
    });
    expect(d).toMatchObject({ tier: 'D', render: 'C', export: 'cards' });
  });

  it('treats a throwing benchmark as a miss and a throwing h264 probe as unknown', async () => {
    const d = await detectTier({
      storage: null,
      probeMain,
      benchmark: () => {
        throw new Error('gpu');
      },
      h264: () => {
        throw new Error('codec');
      },
    });
    expect(d).toMatchObject({ tier: 'C', render: 'C' });
  });

  it('survives a throwing storage and a throwing worker factory', async () => {
    const storage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const d = await detectTier({
      storage,
      probeMain,
      createWorker: () => {
        throw new Error('no workers');
      },
    });
    expect(d.tier).toBe('B');
  });

  it('downgradeSessionTier drops to C and persists', async () => {
    const storage = memStorage();
    await detectTier({ storage, probeMain });
    const d = await downgradeSessionTier('context lost twice', storage);
    expect(d).toMatchObject({ tier: 'C', render: 'C' });
    expect(d.reasons.at(-1)).toBe('context lost twice');
    expect(await detectTier({ storage, probeMain })).toBe(d);
    expect(JSON.parse(storage.data[TIER_STORAGE_KEY]!).render).toBe('C');
  });

  it('downgradeSessionTier keeps D', async () => {
    const storage = memStorage();
    await detectTier({
      storage,
      probeMain: () => ({ mainWebgl2: true, offscreenCanvas: false, videoEncoder: false }),
    });
    expect(await downgradeSessionTier('x', storage)).toMatchObject({ tier: 'D', export: 'cards' });
  });
});
