/**
 * `GpuHandle` members (declaration merging into the frozen `src/render/types.ts`, as
 * P08 designed): what a scene's `gpu` hooks receive. Type-only imports from `three`
 * here are erased, so scenes stay three-free at runtime.
 *
 * ```ts
 * gpu: {
 *   setup(gpu, input, layout) {
 *     const scene = new gpu.three.Scene();
 *     const bg = gpu.objects.flowBackground({ colors: input.palette.scenes.opener });
 *     const burst = gpu.objects.particles({ bursts: [{ time: 2.5, x: 540, y: 960, count: 120 }] });
 *     scene.add(bg.object, burst.object);
 *     return { scene, bg, burst };
 *   },
 *   update(gpu, s, f) {
 *     s.bg.update({ t: f.tLocal, intensity: Math.min(1, f.tLocal / 0.8) });
 *     s.burst.update({ t: f.tLocal });
 *     gpu.render(s.scene);              // camera2d: logical px, y down
 *   },
 *   dispose(_gpu, s) { s.bg.dispose(); s.burst.dispose(); },
 * }
 * ```
 */
import type { Camera, Object3D, OrthographicCamera, WebGLRenderer } from 'three';

import type { LayoutSpec } from '../types';
import type { GpuThree } from './kit';
import type { GpuObjects } from './objects';

declare module '../types' {
  interface GpuHandle {
    /** Curated three.js constructors (`Scene`, `Mesh`, `ShaderMaterial`, …). */
    readonly three: GpuThree;
    /** Ready-made objects: flow background, heat skyline, particles, rings, emblem, confetti. */
    readonly objects: GpuObjects;
    /** The renderer. Prefer `render()`; never change its size or output target. */
    readonly renderer: WebGLRenderer;
    /** The logical frame. */
    readonly spec: LayoutSpec;
    /** Orthographic camera in logical px (x right, y down, origin top-left). */
    readonly camera2d: OrthographicCamera;
    /** Output px per logical px (changes on resize). */
    readonly pxPerUnit: number;
    /** The user seed (`input.seed`). */
    readonly seed: number;
    /**
     * Draw `object` into this frame's L0 target (no clear; depth is shared within the
     * scene). Default camera: `camera2d`.
     */
    render(object: Object3D, camera?: Camera): void;
  }
}

export {};
