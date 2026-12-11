/**
 * GPU particle bursts (plan §5.4: counter-landing burst, star shower): additive soft
 * points in logical px (render with `gpu.camera2d`). Fully analytic: each particle's
 * position is a closed-form function of `t − burst.time`, so any frame can be drawn
 * in any order (seek, export) with identical results. Seeded per burst.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial } from 'three';

import { createPrng, mixSeed } from '../../prng';
import { rgb } from '../color';
import { type GpuObject, type ObjectContext } from './context';

export interface ParticleBurst {
  /** When it fires (seconds, same clock as `update({ t })`). */
  time: number;
  /** Origin, logical px. */
  x: number;
  y: number;
  count: number;
  /** Initial speed, logical px/s (default 900; each particle gets 35–100 %). */
  speed?: number;
  /** Centre direction, radians (0 = right, −π/2 = up). Default −π/2. */
  angle?: number;
  /** Cone width, radians (default 2π = all round). */
  spread?: number;
  /** Lifetime, seconds (default 1.2; each particle gets 60–100 %). */
  life?: number;
  /** Downward acceleration, logical px/s² (default 700). */
  gravity?: number;
  /** Drag (1/s, default 2.2). */
  drag?: number;
  /** Point diameter, logical px (default 12). */
  size?: number;
  /** Colours to pick from (default: white). */
  colors?: readonly string[];
}

export interface ParticlesOptions {
  bursts: readonly ParticleBurst[];
  /** Brightness multiplier (> 1 feeds bloom; default 1.6). */
  intensity?: number;
  /** Seed salt. */
  salt?: number;
}

export interface Particles extends GpuObject<Points> {
  update(u: { t: number; opacity?: number }): void;
  readonly count: number;
}

const VERT = /* glsl */ `
attribute vec3 aOrigin;  // x, y, birth time
attribute vec4 aMotion;  // vx, vy, life, size
attribute vec3 aPhys;    // gravity, drag, twinkle phase
attribute vec3 aColor;
uniform float uTime;
uniform float uPx;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float age = uTime - aOrigin.z;
  float life = aMotion.z;
  float alive = step(0.0, age) * step(age, life);
  float k = aPhys.y;
  float s = k > 0.0 ? (1.0 - exp(-k * age)) / k : age;
  vec2 p = aOrigin.xy + aMotion.xy * s + vec2(0.0, 0.5 * aPhys.x * age * age);
  float u = clamp(age / life, 0.0, 1.0);
  vAlpha = alive * (1.0 - u) * (1.0 - u) * (0.75 + 0.25 * sin(aPhys.z + age * 18.0));
  vColor = aColor;
  gl_PointSize = alive * max(1.0, aMotion.w * uPx * (1.0 - 0.5 * u));
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uIntensity;
uniform float uOpacity;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = smoothstep(1.0, 0.0, r);
  a = a * a * vAlpha * uOpacity;
  gl_FragColor = vec4(vColor * uIntensity * a, 1.0); // additive (SrcAlpha, One)
}
`;

export function createParticles(ctx: ObjectContext, o: ParticlesOptions): Particles {
  const total = Math.max(
    1,
    o.bursts.reduce((n, b) => n + Math.max(0, Math.floor(b.count)), 0),
  );
  const origin = new Float32Array(total * 3);
  const motion = new Float32Array(total * 4);
  const phys = new Float32Array(total * 3);
  const color = new Float32Array(total * 3);
  let i = 0;
  o.bursts.forEach((b, bi) => {
    const prng = createPrng(mixSeed(mixSeed(ctx.seed, o.salt ?? 0x9a17), bi));
    const palette = (b.colors?.length ? b.colors : ['#FFFFFF']).map((c) => rgb(c));
    const speed = b.speed ?? 900;
    const spread = b.spread ?? Math.PI * 2;
    const angle = b.angle ?? -Math.PI / 2;
    const life = b.life ?? 1.2;
    for (let k = 0; k < Math.floor(b.count); k++, i++) {
      const a = angle + (prng.next() - 0.5) * spread;
      const v = speed * (0.35 + 0.65 * prng.next());
      origin.set([b.x, b.y, b.time], i * 3);
      motion.set(
        [
          Math.cos(a) * v,
          Math.sin(a) * v,
          life * (0.6 + 0.4 * prng.next()),
          (b.size ?? 12) * (0.5 + prng.next()),
        ],
        i * 4,
      );
      phys.set([b.gravity ?? 700, b.drag ?? 2.2, prng.next() * Math.PI * 2], i * 3);
      const c = palette[prng.int(palette.length)]!;
      color.set(c, i * 3);
    }
  });
  if (i === 0) origin.set([0, 0, Infinity], 0);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(total * 3), 3));
  geometry.setAttribute('aOrigin', new BufferAttribute(origin, 3));
  geometry.setAttribute('aMotion', new BufferAttribute(motion, 4));
  geometry.setAttribute('aPhys', new BufferAttribute(phys, 3));
  geometry.setAttribute('aColor', new BufferAttribute(color, 3));
  const material = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: { value: 0 },
      uPx: ctx.uniforms.uPx,
      uIntensity: { value: o.intensity ?? 1.6 },
      uOpacity: { value: 1 },
    },
    blending: AdditiveBlending,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  return {
    object: points,
    count: i,
    update(u) {
      material.uniforms.uTime!.value = u.t;
      material.uniforms.uOpacity!.value = u.opacity ?? 1;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
