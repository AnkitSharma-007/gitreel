import { describe, expect, it, vi } from 'vitest';

import { COPY_SCENE_IDS } from '@/core/copy/types';
import { createCompositor, loadGpuCompositor } from '@/render';
import { buildRenderInput, cloneableInput, renderTierOf, timelineVariant } from '@/render/input';
import { layoutSpec, rectInside, safeRect } from '@/render/layout';
import { createLiteCompositor } from '@/render/lite/compositor';
import { placeholderLayout, SCENE_FILE_KEYS, SCENE_REGISTRY, soloRegistry } from '@/render/scenes';
import { DURATION, frameCount, FPS, SCENES, TRANSITION, type SceneId } from '@/render/timeline';
import type { RenderInput, SceneModule, SceneRegistry, TextReport } from '@/render/types';
import { diffCount, pixelHash, ssim } from '../../../app/dev/scenes/_components/pixels';
import { createFakeCanvas } from './fake-canvas';
import { fixtureStats, userFixtures } from './helpers';

const ALL_IDS = [...new Set([...SCENES.full, ...SCENES['low-activity']].map((s) => s.id))];

function spyRegistry(calls: { id: SceneId; tLocal: number; kind: 'bg' | '2d' }[]): SceneRegistry {
  const make = (id: SceneId): SceneModule => ({
    id,
    heroTime: 1,
    layout: () => ({ boxes: {} }),
    draw2dBackground: (_c, _i, tLocal) => void calls.push({ id, tLocal, kind: 'bg' }),
    draw2d: (_c, _i, tLocal) => void calls.push({ id, tLocal, kind: '2d' }),
  });
  return Object.fromEntries(ALL_IDS.map((id) => [id, make(id)])) as unknown as SceneRegistry;
}

function lite(input: RenderInput, scenes: SceneRegistry = SCENE_REGISTRY, log: string[] = []) {
  const { canvas } = createFakeCanvas(input.layout.w, input.layout.h, log);
  const comp = createLiteCompositor(canvas, input, {
    scenes,
    createCanvas: (w, h) => createFakeCanvas(w, h, log).canvas,
  });
  return { comp, canvas, log };
}

describe('registry', () => {
  it('maps every timeline scene id (and copy scene id) to a module with that id', () => {
    expect(ALL_IDS.sort()).toEqual([...COPY_SCENE_IDS].sort());
    for (const id of ALL_IDS) {
      expect(SCENE_REGISTRY[id].id).toBe(id);
      expect(SCENE_REGISTRY[id].heroTime).toBeGreaterThan(0);
      expect(SCENE_FILE_KEYS[id]).toBeTruthy();
    }
  });

  it('hero times lie inside each scene window', () => {
    for (const v of ['full', 'low-activity'] as const) {
      for (const w of SCENES[v]) expect(SCENE_REGISTRY[w.id].heroTime).toBeLessThan(w.duration);
    }
  });

  it('soloRegistry renders one module everywhere', () => {
    const m = SCENE_REGISTRY.stack;
    for (const id of ALL_IDS) expect(soloRegistry(m)[id]).toBe(m);
  });

  it('placeholder boxes stay inside the safe rect in both ratios', () => {
    for (const ratio of ['9:16', '16:9'] as const) {
      const spec = layoutSpec(ratio);
      for (const [name, box] of Object.entries(placeholderLayout(spec).boxes)) {
        expect(rectInside(box, safeRect(spec)), `${ratio} ${name}`).toBe(true);
      }
    }
  });
});

describe('buildRenderInput', () => {
  it('builds a full-story input', () => {
    const stats = fixtureStats('fixture-polyglot');
    const input = buildRenderInput(stats, 'roast', '16:9', 'A');
    expect(input.variant).toBe('full');
    expect(input.copy.map((c) => c.sceneId)).toEqual(SCENES.full.map((s) => s.id));
    expect(input.layout.ratio).toBe('16:9');
    expect(input.palette.tone).toBe('roast');
    expect(input.tier).toBe('A');
    expect(input.assets.fontsReady).toBe(false);
    expect(input.seed).toBe(buildRenderInput(stats, 'clean', '9:16', 'C').seed);
  });

  it('builds a low-activity input with the 16 s scenes', () => {
    const input = buildRenderInput(fixtureStats('fixture-zero'), 'roast', '9:16', 'D');
    expect(input.variant).toBe('low');
    expect(timelineVariant(input.variant)).toBe('low-activity');
    expect(input.copy.map((c) => c.sceneId)).toEqual(SCENES['low-activity'].map((s) => s.id));
    expect(input.tier).toBe('C');
    expect(renderTierOf('B')).toBe('B');
  });

  it('is structured-cloneable once the debug sink is dropped', () => {
    const input = {
      ...buildRenderInput(fixtureStats('fixture-heavy'), 'clean', '9:16', 'C'),
      debug: { text: () => {} },
    };
    expect(() => structuredClone(input)).toThrow();
    const clone = structuredClone(cloneableInput(input));
    expect(clone.copy).toEqual(input.copy);
    expect(clone.assets.noise.data).toEqual(input.assets.noise.data);
  });
});

describe('Lite compositor', () => {
  const stats = fixtureStats('fixture-polyglot');

  it('switches scenes exactly at timeline boundaries (28 s)', () => {
    const calls: { id: SceneId; tLocal: number; kind: 'bg' | '2d' }[] = [];
    const input = buildRenderInput(stats, 'clean', '9:16', 'C');
    const { comp } = lite(input, spyRegistry(calls));
    const seen: SceneId[] = [];
    for (let f = 0; f <= frameCount('full'); f++) {
      calls.length = 0;
      comp.render(f / FPS);
      const current = calls[0]!.id;
      if (seen.at(-1) !== current) seen.push(current);
    }
    expect(seen).toEqual(SCENES.full.map((s) => s.id));
    for (const w of SCENES.full) {
      calls.length = 0;
      comp.render(w.start);
      expect(calls[0]).toMatchObject({ id: w.id, tLocal: 0, kind: 'bg' });
      expect(calls).toHaveLength(2);
    }
  });

  it('switches scenes at the 16 s low-activity boundaries', () => {
    const calls: { id: SceneId; tLocal: number; kind: 'bg' | '2d' }[] = [];
    const input = buildRenderInput(fixtureStats('fixture-zero'), 'clean', '9:16', 'C');
    const { comp } = lite(input, spyRegistry(calls));
    const seen: SceneId[] = [];
    for (let f = 0; f <= frameCount('low-activity'); f++) {
      calls.length = 0;
      comp.render(f / FPS);
      if (seen.at(-1) !== calls[0]!.id) seen.push(calls[0]!.id);
    }
    expect(seen).toEqual(['opener', 'quiet', 'archetype', 'finale']);
    calls.length = 0;
    comp.render(DURATION['low-activity'] + 5);
    expect(calls[0]).toMatchObject({ id: 'finale', tLocal: 3 });
  });

  it('crossfades: during a transition both scenes draw, the incoming one at tLocal 0', () => {
    const calls: { id: SceneId; tLocal: number; kind: 'bg' | '2d' }[] = [];
    const input = buildRenderInput(stats, 'clean', '9:16', 'C');
    const { comp, log } = lite(input, spyRegistry(calls));
    comp.render(3 - TRANSITION / 2);
    expect(calls.map((c) => c.id)).toEqual(['opener', 'opener', 'heatwave', 'heatwave']);
    expect(calls[2]!.tLocal).toBe(0);
    expect(
      log.filter((l) => l.startsWith('globalAlpha=')).some((l) => l === 'globalAlpha=0.5000'),
    ).toBe(true);
    calls.length = 0;
    comp.render(3 - TRANSITION - 0.01);
    expect(calls.map((c) => c.id)).toEqual(['opener', 'opener']);
  });

  it('is deterministic: identical draw calls for the same t', () => {
    const input = buildRenderInput(stats, 'roast', '9:16', 'C');
    for (const t of [0, 1.7, 2.8, 8.8, 15, 27.9]) {
      const a = lite(input);
      const b = lite(input);
      a.comp.render(t);
      b.comp.render(t);
      expect(a.log.length).toBeGreaterThan(50);
      expect(b.log).toEqual(a.log);
    }
  });

  it('renders different frames for different t (grain moves too)', () => {
    const input = buildRenderInput(stats, 'clean', '9:16', 'C');
    const a = lite(input);
    const b = lite(input);
    a.comp.render(1);
    b.comp.render(1 + 1 / FPS);
    expect(b.log).not.toEqual(a.log);
  });

  it('reports tier C, scales to the output, and is inert after dispose', () => {
    const input = buildRenderInput(stats, 'clean', '9:16', 'A');
    const { comp, canvas, log } = lite(input);
    expect(comp.tier).toBe('C');
    comp.resize(270, 480, 2);
    expect([canvas.width, canvas.height]).toEqual([540, 960]);
    comp.render(1);
    expect(log).toContain('setTransform(0.5000,0,0,0.5000,0,0)');
    comp.dispose();
    log.length = 0;
    comp.render(2);
    comp.resize(1, 1, 1);
    comp.dispose();
    expect(log).toEqual([]);
  });

  it('every placeholder text block for every fixture × tone × ratio is reported, inside the frame', () => {
    for (const name of userFixtures()) {
      const s = fixtureStats(name);
      for (const tone of ['clean', 'roast'] as const) {
        for (const ratio of ['9:16', '16:9'] as const) {
          const reports: TextReport[] = [];
          const input = {
            ...buildRenderInput(s, tone, ratio, 'C'),
            debug: { text: (r: TextReport) => reports.push(r) },
          };
          const { comp } = lite(input);
          for (const w of SCENES[timelineVariant(input.variant)])
            comp.render(w.start + SCENE_REGISTRY[w.id].heroTime);
          expect(reports.length).toBeGreaterThan(0);
          const frame = { x: 0, y: 0, w: input.layout.w, h: input.layout.h };
          for (const r of reports)
            expect(rectInside(r.bounds, frame), `${name} ${tone} ${ratio} ${r.key}`).toBe(true);
        }
      }
    }
  });

  it('draws Lottie placements between background and type when a renderer is plugged in', () => {
    const order: string[] = [];
    const lottieScene: SceneModule = {
      id: 'dev-lottie',
      heroTime: 1,
      layout: () => ({ boxes: {} }),
      draw2dBackground: () => void order.push('bg'),
      draw2d: () => void order.push('2d'),
      lottie: {
        assets: () => [{ id: 'badge', url: '/x.json' }],
        frameAt: (f) => [
          { asset: 'badge', frame: f.tLocal * 30, rect: { x: 0, y: 0, w: 10, h: 10 } },
        ],
      },
    };
    const lottie = {
      preload: vi.fn(() => Promise.resolve()),
      draw: vi.fn(() => void order.push('lottie')),
      dispose: vi.fn(),
    };
    const input = buildRenderInput(stats, 'clean', '9:16', 'C');
    const { canvas } = createFakeCanvas(1080, 1920);
    const comp = createLiteCompositor(canvas, input, {
      scenes: soloRegistry(lottieScene),
      lottie,
      createCanvas: (w, h) => createFakeCanvas(w, h).canvas,
    });
    expect(lottie.preload).toHaveBeenCalled();
    comp.render(1);
    expect(order).toEqual(['bg', 'lottie', '2d']);
    expect(lottie.draw).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ asset: 'badge', frame: 30 }),
    ]);
    comp.dispose();
    expect(lottie.dispose).toHaveBeenCalled();
  });

  it('throws without a 2D context', () => {
    const canvas = { width: 1, height: 1, getContext: () => null } as unknown as HTMLCanvasElement;
    expect(() =>
      createLiteCompositor(canvas, buildRenderInput(stats, 'clean', '9:16', 'C'), {
        scenes: SCENE_REGISTRY,
      }),
    ).toThrow(/2D context/);
  });
});

describe('createCompositor', () => {
  it('loads the P10 GPU module through the dynamic-import slot', async () => {
    const gpu = await loadGpuCompositor();
    expect(typeof gpu?.createGpuCompositor).toBe('function');
    expect(typeof gpu?.createLottieRenderer).toBe('function');
  });

  it.each(['A', 'B', 'C', 'D'] as const)('tier %s → Lite (tier C) in Node', async (tier) => {
    const input = buildRenderInput(fixtureStats('fixture-heavy'), 'clean', '9:16', tier);
    const { canvas } = createFakeCanvas(1080, 1920);
    // The Lite grain needs a scratch canvas; Node has no OffscreenCanvas, so stub one.
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(w: number, h: number) {
          return createFakeCanvas(w, h).canvas;
        }
      },
    );
    try {
      const comp = await createCompositor(canvas, input, tier);
      expect(comp.tier).toBe('C');
      comp.render(5);
      comp.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('pixels (golden-frame comparison)', () => {
  const img = (fill: (i: number) => number, w = 32, h = 32) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const v = fill(i);
      data.set([v, v, v, 255], i * 4);
    }
    return { width: w, height: h, data };
  };

  it('ssim is 1 for identical images and drops with noise', () => {
    const a = img((i) => (i * 7) % 256);
    expect(ssim(a, a)).toBeCloseTo(1, 10);
    const b = img((i) => ((i * 7) % 256) ^ (i % 3 === 0 ? 64 : 0));
    expect(ssim(a, b)).toBeLessThan(0.99);
    expect(
      ssim(
        a,
        img(() => 0, 16, 16),
      ),
    ).toBe(0);
  });

  it('diffCount and pixelHash', () => {
    const a = img((i) => i % 256);
    const b = img((i) => (i === 5 ? 99 : i % 256));
    expect(diffCount(a, a)).toBe(0);
    expect(diffCount(a, b)).toBe(1);
    expect(
      diffCount(
        a,
        img(() => 0, 8, 8),
      ),
    ).toBe(Infinity);
    expect(pixelHash(a)).toBe(pixelHash(img((i) => i % 256)));
    expect(pixelHash(a)).not.toBe(pixelHash(b));
  });
});
