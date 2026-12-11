/**
 * Emblem rim light (plan §5.4 scenes 1 and 6): a disc with an optional avatar inside, a
 * thin rotating duotone rim and a soft outer halo. Logical px (render with
 * `gpu.camera2d`). Output is premultiplied: the avatar disc is opaque, the halo adds.
 */
import {
  CustomBlending,
  DoubleSide,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  Texture,
} from 'three';

import { vec3, type GpuObject, type ObjectContext } from './context';

export interface EmblemOptions {
  /** Centre, logical px. */
  x: number;
  y: number;
  /** Disc radius, logical px. */
  radius: number;
  /** Rim duotone `[a, b]`. */
  colors: readonly [string, string];
  /** Avatar to show inside the disc (not owned: never closed here). */
  avatar?: ImageBitmap | null;
  /** Disc fill when there is no avatar (default ink-900). */
  fill?: string;
  /** Rim width, logical px (default 6). */
  rim?: number;
  /** Halo reach, logical px (default radius × 0.9). */
  halo?: number;
}

export interface EmblemUpdate {
  t: number;
  /** 0–1: rim + halo strength (and disc opacity). Default 1. */
  intensity?: number;
  /** Disc scale (pop-in), default 1. */
  scale?: number;
}

export interface Emblem extends GpuObject<Mesh> {
  update(u: EmblemUpdate): void;
}

const VERT = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D tAvatar;
uniform bool uHasAvatar;
uniform float uRadius;
uniform float uRim;
uniform float uHalo;
uniform float uIntensity;
uniform float uTime;
uniform float uPx;
uniform vec3 uA;
uniform vec3 uB;
uniform vec3 uFill;
varying vec2 vP;
void main() {
  float r = length(vP);
  float aa = 1.5 / max(uPx, 1e-3);
  float disc = smoothstep(uRadius + aa, uRadius - aa, r);
  vec3 inner = uFill;
  if (uHasAvatar) {
    vec2 uv = vP / (2.0 * uRadius) + 0.5;
    inner = texture2D(tAvatar, vec2(uv.x, uv.y)).rgb;
  }
  float ang = atan(vP.y, vP.x) / 6.2831853 + 0.5;
  float k = 0.5 + 0.5 * sin(6.2831853 * (ang + uTime * 0.12));
  vec3 rimCol = mix(uA, uB, k);
  float dr = abs(r - uRadius - uRim * 0.5);
  float rim = smoothstep(uRim * 0.5 + aa, uRim * 0.5 - aa, dr);
  float halo = exp(-max(r - uRadius, 0.0) / max(uHalo * 0.35, 1.0)) * (1.0 - disc);
  vec3 add = rimCol * (rim * 1.6 + halo * 0.55) * uIntensity;
  float a = disc * uIntensity;
  gl_FragColor = vec4(inner * a + add * (1.0 - a), a);
}
`;

export function createEmblem(ctx: ObjectContext, o: EmblemOptions): Emblem {
  const rim = o.rim ?? 6;
  const halo = o.halo ?? o.radius * 0.9;
  const size = (o.radius + rim + halo) * 2;
  const geometry = new PlaneGeometry(size, size);
  let texture: Texture | null = null;
  if (o.avatar) {
    texture = new Texture(o.avatar);
    // ImageBitmaps can't be flipped on upload; logical px are y-down, so no flip needed.
    texture.flipY = false;
    texture.needsUpdate = true;
  }
  const material = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      tAvatar: { value: texture },
      uHasAvatar: { value: !!texture },
      uRadius: { value: o.radius },
      uRim: { value: rim },
      uHalo: { value: halo },
      uIntensity: { value: 1 },
      uTime: { value: 0 },
      uPx: ctx.uniforms.uPx,
      uA: { value: vec3(o.colors[0]) },
      uB: { value: vec3(o.colors[1]) },
      uFill: { value: vec3(o.fill ?? '#0E0E17') },
    },
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
  });
  const mesh = new Mesh(geometry, material);
  mesh.position.set(o.x, o.y, 0);
  mesh.frustumCulled = false;
  return {
    object: mesh,
    update(u) {
      material.uniforms.uTime!.value = u.t;
      material.uniforms.uIntensity!.value = Math.min(1, Math.max(0, u.intensity ?? 1));
      const s = u.scale ?? 1;
      mesh.scale.set(s, s, 1);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture?.dispose();
    },
  };
}
