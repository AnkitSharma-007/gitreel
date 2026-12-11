/**
 * The 3D heat skyline (plan §5.4 scene 2): one instanced bar per calendar day, height =
 * count (log scale), emissive colour = heat level. Portrait lays the year out as a 3×4
 * grid of month blocks under a top-down tilt; landscape as the classic 53×7 strip, seen
 * side-on. Bars rise with a seeded stagger; the peak day can ignite (bloom); a day range
 * can be lit (Streak's trail).
 *
 * The bar layout and camera math live in `skyline-layout.ts` (three-free), so the 2D
 * layer can project callouts with the same pose.
 */
import {
  BoxGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PerspectiveCamera,
  ShaderMaterial,
  Vector3,
} from 'three';

import { createPrng, mixSeed } from '../../prng';
import type { Palette } from '../../types';
import { rgb, type Rgb } from '../color';
import { type GpuObject, type ObjectContext } from './context';
import {
  BAR_FOOTPRINT,
  skylineLayout,
  skylinePose,
  type CameraPose,
  type SkylineArrangement,
  type SkylineGeometry,
  type SkylinePoseInput,
  type Vec3,
} from './skyline-layout';

export interface HeatSkylineOptions {
  /** `stats.calendar.counts` (365/366). */
  counts: readonly number[];
  /** `stats.calendar.levels`. */
  levels: readonly number[];
  /** `stats.year`. */
  year: number;
  /** `input.palette.heat`. */
  heat: Palette['heat'];
  /** Default: 'months' in portrait, 'strip' in landscape. */
  arrangement?: SkylineArrangement;
  /** Tallest bar, world units (default 6). */
  maxHeight?: number;
}

export interface HeatSkylineUpdate {
  /** Seconds (scene-local). */
  t: number;
  /** When the rise starts (s). Default 0. */
  riseStart?: number;
  /** Seconds for one bar to grow. Default 0.6. */
  riseDuration?: number;
  /** Spread of the per-bar start offsets (s). Default 1.2. */
  stagger?: number;
  /** Global height multiplier 0–1. Default 1. */
  grow?: number;
  /** Emissive multiplier. Default 1. */
  glow?: number;
  /** Peak-day ignition 0–1 (extra emissive on that bar). Default 0. */
  peak?: number;
  /** Light the days `[from, to]` (inclusive) by `amount` 0–1. */
  highlight?: { from: number; to: number; amount: number };
  /** Camera state; omit to keep the last pose. */
  pose?: Omit<SkylinePoseInput, 'aspect'>;
}

export interface HeatSkyline extends GpuObject<Group> {
  readonly geometry: SkylineGeometry;
  /** Render the skyline with this camera: `gpu.render(sky.object, sky.camera)`. */
  readonly camera: PerspectiveCamera;
  /** The pose last applied (for `projectPoint`). */
  readonly pose: CameraPose;
  update(u: HeatSkylineUpdate): void;
  /** World position of the top of day `index`'s full-grown bar. */
  dayTop(index: number): Vec3;
}

const VERT = /* glsl */ `
attribute float aHeight;
attribute float aLevel;
attribute float aDelay;
attribute float aDay;
uniform float uTime;
uniform float uRiseStart;
uniform float uRiseDuration;
uniform float uStagger;
uniform float uGrow;
uniform float uPeakDay;
uniform float uPeak;
uniform vec3 uHi;
uniform vec3 uHeat[5];
varying vec3 vNormal;
varying vec3 vColor;
varying float vEmis;
varying float vTop;
void main() {
  float k = clamp((uTime - uRiseStart - aDelay * uStagger) / uRiseDuration, 0.0, 1.0);
  k = 1.0 - pow(1.0 - k, 3.0);
  float h = max(0.02, aHeight * k * uGrow);
  vec3 p = position;
  p.y *= h;
  mat4 m = modelMatrix * instanceMatrix;
  vNormal = normalize(mat3(m) * normal);
  int li = int(aLevel + 0.5);
  vColor = uHeat[li];
  float isPeak = (1.0 - step(0.5, abs(aDay - uPeakDay))) * uPeak;
  float hi = step(uHi.x - 0.5, aDay) * step(aDay, uHi.y + 0.5) * uHi.z;
  vEmis = 0.18 + aLevel * 0.2 + isPeak * 2.4 + hi * 1.3;
  vTop = position.y;
  gl_Position = projectionMatrix * viewMatrix * m * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uGlow;
varying vec3 vNormal;
varying vec3 vColor;
varying float vEmis;
varying float vTop;
void main() {
  vec3 n = normalize(vNormal);
  float diff = max(dot(n, normalize(vec3(0.35, 0.9, 0.45))), 0.0);
  float top = step(0.5, n.y);
  vec3 base = vColor * (0.28 + 0.5 * diff);
  vec3 emis = vColor * vEmis * (0.45 + 0.55 * top) * (0.55 + 0.45 * vTop) * uGlow;
  gl_FragColor = vec4(base * 0.6 + emis, 1.0);
}
`;

export function createHeatSkyline(ctx: ObjectContext, o: HeatSkylineOptions): HeatSkyline {
  const arrangement = o.arrangement ?? (ctx.spec.orientation === 'portrait' ? 'months' : 'strip');
  const geo = skylineLayout({
    counts: o.counts,
    levels: o.levels,
    year: o.year,
    arrangement,
    maxHeight: o.maxHeight,
  });
  const n = Math.max(1, geo.days.length);
  const box = new BoxGeometry(BAR_FOOTPRINT, 1, BAR_FOOTPRINT);
  box.translate(0, 0.5, 0); // base on y = 0, unit height

  const heat = o.heat.map((c) => rgb(c)) as Rgb[];
  const material = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: { value: 0 },
      uRiseStart: { value: 0 },
      uRiseDuration: { value: 0.6 },
      uStagger: { value: 1.2 },
      uGrow: { value: 1 },
      uGlow: { value: 1 },
      uPeakDay: { value: geo.peakIndex },
      uPeak: { value: 0 },
      uHi: { value: new Vector3(-10, -10, 0) },
      uHeat: { value: heat.map(([r, g, b]) => new Vector3(r, g, b)) },
    },
  });
  const mesh = new InstancedMesh(box, material, n);
  mesh.frustumCulled = false;
  const heights = new Float32Array(n);
  const levels = new Float32Array(n);
  const delays = new Float32Array(n);
  const dayIdx = new Float32Array(n);
  const prng = createPrng(mixSeed(ctx.seed, 0x5c71));
  const m = new Matrix4();
  geo.days.forEach((d, i) => {
    m.makeTranslation(d.x, 0, d.z);
    mesh.setMatrixAt(i, m);
    heights[i] = d.height;
    levels[i] = d.level;
    // Rise sweeps through the year (Jan first) with a little seeded jitter.
    delays[i] = Math.min(
      1,
      (d.index / Math.max(1, geo.days.length - 1)) * 0.85 + prng.next() * 0.15,
    );
    dayIdx[i] = d.index;
  });
  if (!geo.days.length) {
    m.makeScale(0, 0, 0);
    mesh.setMatrixAt(0, m);
  }
  box.setAttribute('aHeight', new InstancedBufferAttribute(heights, 1));
  box.setAttribute('aLevel', new InstancedBufferAttribute(levels, 1));
  box.setAttribute('aDelay', new InstancedBufferAttribute(delays, 1));
  box.setAttribute('aDay', new InstancedBufferAttribute(dayIdx, 1));
  mesh.instanceMatrix.needsUpdate = true;

  const group = new Group();
  group.add(mesh);
  const aspect = ctx.spec.w / ctx.spec.h;
  const camera = new PerspectiveCamera(35, aspect, 0.1, 400);
  let pose: CameraPose = skylinePose(geo, { month: 0, reveal: 1, aspect });
  const applyPose = (p: CameraPose) => {
    pose = p;
    camera.fov = p.fov;
    camera.aspect = aspect;
    camera.position.set(p.position[0], p.position[1], p.position[2]);
    camera.up.set(0, 1, 0);
    camera.lookAt(p.target[0], p.target[1], p.target[2]);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  };
  applyPose(pose);

  return {
    object: group,
    geometry: geo,
    camera,
    get pose() {
      return pose;
    },
    update(u) {
      const un = material.uniforms;
      un.uTime!.value = u.t;
      un.uRiseStart!.value = u.riseStart ?? 0;
      un.uRiseDuration!.value = Math.max(1e-3, u.riseDuration ?? 0.6);
      un.uStagger!.value = u.stagger ?? 1.2;
      un.uGrow!.value = u.grow ?? 1;
      un.uGlow!.value = u.glow ?? 1;
      un.uPeak!.value = u.peak ?? 0;
      const hi = u.highlight;
      (un.uHi!.value as Vector3).set(hi?.from ?? -10, hi?.to ?? -10, hi?.amount ?? 0);
      if (u.pose) applyPose(skylinePose(geo, { ...u.pose, aspect }));
    },
    dayTop(index) {
      const d = geo.days[index];
      return d ? [d.x, d.height, d.z] : [0, 0, 0];
    },
    dispose() {
      box.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
