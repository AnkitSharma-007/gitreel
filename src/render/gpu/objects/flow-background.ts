/**
 * The flow-gradient background (plan §2.5 L0): a fullscreen domain-warped field in a
 * palette pair. Draw it first; it ignores the camera and depth.
 */
import { Mesh, ShaderMaterial } from 'three';

import { mixSeed } from '../../prng';
import { seedUniform } from '../color';
import { FLOW_FRAG } from '../shaders/flow';
import { FULLSCREEN_VERT } from '../shaders/common';
import { vec3, type GpuObject, type ObjectContext } from './context';

export interface FlowBackgroundOptions {
  /** `[from, to]`, e.g. `input.palette.scenes.opener`. */
  colors: readonly [string, string];
  /** Base colour (default ink-950 `#07070C`). */
  ink?: string;
  /** Field scale (default 2.2; larger = busier). */
  scale?: number;
  /** Drift speed (default 0.35). */
  speed?: number;
  /** Bright vein strength 0–1 (feeds bloom, default 1). */
  veins?: number;
  /** Seed salt so two backgrounds in one story differ. */
  salt?: number;
}

export interface FlowBackgroundUpdate {
  /** Seconds (scene-local or global; only differences matter). */
  t: number;
  /** 0 = ink, 1 = full field (bloom from black). Default 1. */
  intensity?: number;
  /** Swap the palette pair. */
  colors?: readonly [string, string];
}

export interface FlowBackground extends GpuObject<Mesh> {
  update(u: FlowBackgroundUpdate): void;
}

export function createFlowBackground(ctx: ObjectContext, o: FlowBackgroundOptions): FlowBackground {
  const { w, h } = ctx.spec;
  const material = new ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: FLOW_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seedUniform(mixSeed(ctx.seed, o.salt ?? 0)) },
      uIntensity: { value: 1 },
      uScale: { value: o.scale ?? 2.2 },
      uSpeed: { value: o.speed ?? 0.35 },
      uVeins: { value: o.veins ?? 1 },
      uColorA: { value: vec3(o.colors[0]) },
      uColorB: { value: vec3(o.colors[1]) },
      uInk: { value: vec3(o.ink ?? '#07070C') },
      uAspect: { value: w >= h ? [w / h, 1] : [1, h / w] },
    },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new Mesh(ctx.fullscreen, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  return {
    object: mesh,
    update(u) {
      const un = material.uniforms;
      un.uTime!.value = u.t;
      un.uIntensity!.value = u.intensity ?? 1;
      if (u.colors) {
        un.uColorA!.value = vec3(u.colors[0]);
        un.uColorB!.value = vec3(u.colors[1]);
      }
    },
    dispose() {
      material.dispose();
    },
  };
}
