/**
 * Finale confetti (plan §5.4 scene 7): instanced paper quads that fall, sway and flip.
 * Analytic in `t` (seek-safe), seeded. Logical px (render with `gpu.camera2d`).
 */
import {
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';

import { createPrng, mixSeed } from '../../prng';
import type { Rect } from '../../types';
import { rgb } from '../color';
import { type GpuObject, type ObjectContext } from './context';

export interface ConfettiOptions {
  /** Region the pieces fall through (they spawn just above it), logical px. */
  area: Rect;
  /** When the first pieces start falling (seconds). */
  start: number;
  /** Pieces (default 140). */
  count?: number;
  /** Spawn window: pieces start over this many seconds (default 1.6). */
  spread?: number;
  colors: readonly string[];
  /** Piece size `[w, h]`, logical px (default `[14, 22]`). */
  size?: readonly [number, number];
  /** Fall speed, logical px/s (default 420). */
  fall?: number;
}

export interface Confetti extends GpuObject<InstancedMesh> {
  update(u: { t: number; opacity?: number }): void;
}

const VERT = /* glsl */ `
attribute vec4 aSeed;   // x0 (0..1), delay (0..1), spin speed, phase
attribute vec3 aColor;
uniform float uTime;
uniform float uStart;
uniform float uSpread;
uniform float uFall;
uniform vec4 uArea;
uniform vec2 uSize;
varying vec3 vColor;
varying float vShade;
varying float vAlive;
void main() {
  float age = uTime - uStart - aSeed.y * uSpread;
  vAlive = step(0.0, age);
  float a = max(age, 0.0);
  float x = uArea.x + aSeed.x * uArea.z + sin(a * (1.4 + aSeed.z * 0.4) + aSeed.w) * 26.0;
  float y = uArea.y - 40.0 + uFall * (0.75 + 0.5 * fract(aSeed.w * 3.7)) * a;
  float spin = a * aSeed.z * 5.0 + aSeed.w;
  float flip = cos(a * (3.0 + aSeed.z * 2.0) + aSeed.w * 2.0);
  vec2 local = position.xy * uSize * vec2(flip, 1.0);
  float c = cos(spin), s = sin(spin);
  local = vec2(c * local.x - s * local.y, s * local.x + c * local.y);
  vColor = aColor;
  vShade = 0.55 + 0.45 * abs(flip);
  vAlive *= step(y, uArea.y + uArea.w + 40.0);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(x + local.x, y + local.y, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uOpacity;
varying vec3 vColor;
varying float vShade;
varying float vAlive;
void main() {
  if (vAlive < 0.5) discard;
  float a = uOpacity;
  gl_FragColor = vec4(vColor * vShade * a, a);
}
`;

export function createConfetti(ctx: ObjectContext, o: ConfettiOptions): Confetti {
  const n = Math.max(1, Math.floor(o.count ?? 140));
  const geometry = new PlaneGeometry(1, 1);
  const seeds = new Float32Array(n * 4);
  const colors = new Float32Array(n * 3);
  const prng = createPrng(mixSeed(ctx.seed, 0xc0ff));
  const palette = (o.colors.length ? o.colors : ['#FFFFFF']).map((c) => rgb(c));
  for (let i = 0; i < n; i++) {
    seeds.set([prng.next(), prng.next(), 0.5 + prng.next(), prng.next() * Math.PI * 2], i * 4);
    colors.set(palette[prng.int(palette.length)]!, i * 3);
  }
  geometry.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
  geometry.setAttribute('aColor', new InstancedBufferAttribute(colors, 3));
  const size = o.size ?? [14, 22];
  const material = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: { value: 0 },
      uStart: { value: o.start },
      uSpread: { value: o.spread ?? 1.6 },
      uFall: { value: o.fall ?? 420 },
      uArea: { value: [o.area.x, o.area.y, o.area.w, o.area.h] },
      uSize: { value: [size[0], size[1]] },
      uOpacity: { value: 1 },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
  });
  const mesh = new InstancedMesh(geometry, material, n);
  mesh.frustumCulled = false;
  return {
    object: mesh,
    update(u) {
      material.uniforms.uTime!.value = u.t;
      material.uniforms.uOpacity!.value = u.opacity ?? 1;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
