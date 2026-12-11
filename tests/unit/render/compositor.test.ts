import { describe, expect, it } from 'vitest';

import { COPY_SCENE_IDS } from '@/core/copy/types';
import { loadGpuCompositor } from '@/render';
import { buildRenderInput } from '@/render/input';
import { createLiteCompositor } from '@/render/lite/compositor';
import { SCENE_FILE_KEYS, SCENE_REGISTRY } from '@/render/scenes';
import { DURATION, frameCount, FPS, SCENES, TRANSITION, type SceneId } from '@/render/timeline';
import type { RenderInput, SceneModule, SceneRegistry } from '@/render/types';
import { createFakeCanvas } from './fake-canvas';
import { fixtureStats } from './helpers';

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
});

describe('createCompositor', () => {
  it('loads the P10 GPU module through the dynamic-import slot', async () => {
    const gpu = await loadGpuCompositor();
    expect(typeof gpu?.createGpuCompositor).toBe('function');
    expect(typeof gpu?.createLottieRenderer).toBe('function');
  });
});
