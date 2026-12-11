/**
 * Language orbit rings (plan §5.4 scene 4): concentric glowing rings in the official
 * language colours, thickness ∝ share, tilted into ellipses, each with a comet
 * highlight orbiting it. Logical px (render with `gpu.camera2d`). Rings sweep in with
 * `appear` (0 → 1 per ring, e.g. on consecutive beats).
 */
import { AdditiveBlending, DoubleSide, Group, Mesh, PlaneGeometry, ShaderMaterial } from 'three';

import { createPrng, mixSeed } from '../../prng';
import { vec3, type GpuObject, type ObjectContext } from './context';

export interface OrbitRingSpec {
  /** `#RRGGBB` (linguist colour). */
  color: string;
  /** 0–1. */
  share: number;
}

export interface OrbitRingsOptions {
  /** Outermost first (e.g. `stats.languages.top`, sorted by share desc). */
  rings: readonly OrbitRingSpec[];
  /** Centre, logical px. */
  x: number;
  y: number;
  /** Centre-line radius of the outermost ring, logical px. */
  radius: number;
  /** Gap between rings, logical px (default 18). */
  gap?: number;
  /** Ring thickness at share 0 / share 1, logical px (defaults 8 / 64). */
  minThickness?: number;
  maxThickness?: number;
  /** Vertical squash 0–1 (1 = circles; default 0.42). */
  tilt?: number;
  /** Rotation of the ellipses, radians (default −0.18). */
  roll?: number;
}

export interface OrbitRingsUpdate {
  t: number;
  /** Sweep-in per ring (array) or for all rings (number), 0–1. Default 1. */
  appear?: number | readonly number[];
  /** Emissive multiplier (default 1). */
  glow?: number;
}

export interface OrbitRings extends GpuObject<Group> {
  update(u: OrbitRingsUpdate): void;
  /** Centre-line radius and thickness of each ring, logical px (for 2D labels). */
  readonly radii: readonly { radius: number; thickness: number }[];
}

const VERT = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uRadius;
uniform float uThickness;
uniform float uTilt;
uniform float uRoll;
uniform float uAppear;
uniform float uTime;
uniform float uSpeed;
uniform float uPhase;
uniform float uGlow;
uniform float uPx;
uniform vec3 uColor;
varying vec2 vP;
void main() {
  float c = cos(uRoll), s = sin(uRoll);
  vec2 p = vec2(c * vP.x + s * vP.y, -s * vP.x + c * vP.y);
  vec2 q = vec2(p.x, p.y / uTilt);
  float r = length(q);
  float d = abs(r - uRadius);
  float half_ = uThickness * 0.5;
  float aa = 1.5 / max(uPx, 1e-3);
  float band = smoothstep(half_ + aa, half_ - aa, d);
  float halo = exp(-max(d - half_, 0.0) / (10.0 + uThickness * 0.6)) * 0.35;
  // Sweep: angle from the top, clockwise in screen space (y down).
  float ang = fract(atan(q.x, -q.y) / 6.2831853 + 1.0);
  float sweep = smoothstep(uAppear + 0.004, uAppear - 0.004, ang) * step(0.0005, uAppear);
  float head = fract(uPhase + uTime * uSpeed);
  float da = abs(fract(ang - head + 0.5) - 0.5);
  float comet = exp(-da * 40.0) * band;
  // Back half (top of the ellipse) is dimmer: depth cue.
  float depth = 0.7 + 0.3 * smoothstep(-uRadius * uTilt, uRadius * uTilt, p.y);
  vec3 col = uColor * (band * (0.55 + 0.45 * (1.0 - d / max(half_, 1e-3))) + halo) * depth;
  col += vec3(1.0) * comet * 0.9;
  col *= uGlow * sweep;
  gl_FragColor = vec4(col, 1.0); // additive (SrcAlpha, One): alpha 1 keeps the full colour
}
`;

export function createOrbitRings(ctx: ObjectContext, o: OrbitRingsOptions): OrbitRings {
  const gap = o.gap ?? 18;
  const minT = o.minThickness ?? 8;
  const maxT = o.maxThickness ?? 64;
  const tilt = o.tilt ?? 0.42;
  const roll = o.roll ?? -0.18;
  const group = new Group();
  group.position.set(o.x, o.y, 0);
  const radii: { radius: number; thickness: number }[] = [];
  let r = o.radius;
  const prng = createPrng(mixSeed(ctx.seed, 0x0b17));
  const parts: { geometry: PlaneGeometry; material: ShaderMaterial }[] = [];
  o.rings.forEach((ring, i) => {
    const th = minT + (maxT - minT) * Math.min(1, Math.max(0, ring.share));
    if (i > 0) r -= radii[i - 1]!.thickness / 2 + gap + th / 2;
    const radius = Math.max(th / 2 + 1, r);
    radii.push({ radius, thickness: th });
    const size = (radius + th + 60) * 2;
    const geometry = new PlaneGeometry(size, size);
    const material = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uRadius: { value: radius },
        uThickness: { value: th },
        uTilt: { value: tilt },
        uRoll: { value: roll },
        uAppear: { value: 1 },
        uTime: { value: 0 },
        uSpeed: { value: (0.08 + prng.next() * 0.1) * (i % 2 ? -1 : 1) },
        uPhase: { value: prng.next() },
        uGlow: { value: 1 },
        uPx: ctx.uniforms.uPx,
        uColor: { value: vec3(ring.color) },
      },
      blending: AdditiveBlending,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    });
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    group.add(mesh);
    parts.push({ geometry, material });
  });
  return {
    object: group,
    radii,
    update(u) {
      parts.forEach(({ material }, i) => {
        const a = typeof u.appear === 'number' ? u.appear : (u.appear?.[i] ?? 1);
        const un = material.uniforms;
        un.uAppear!.value = Math.min(1, Math.max(0, a));
        un.uTime!.value = u.t;
        un.uGlow!.value = u.glow ?? 1;
      });
    },
    dispose() {
      for (const p of parts) {
        p.geometry.dispose();
        p.material.dispose();
      }
    },
  };
}
