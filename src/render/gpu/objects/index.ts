/**
 * Reusable GPU building blocks for scenes (P13/P14), bound to a compositor's context
 * and exposed on the handle as `gpu.objects.*`. Scenes never import this file (or
 * `three`) directly: they get it through `GpuHandle`, so three stays in the async chunk.
 */
import { createConfetti, type Confetti, type ConfettiOptions } from './confetti';
import type { ObjectContext } from './context';
import { createEmblem, type Emblem, type EmblemOptions } from './emblem';
import {
  createFlowBackground,
  type FlowBackground,
  type FlowBackgroundOptions,
} from './flow-background';
import { createHeatSkyline, type HeatSkyline, type HeatSkylineOptions } from './heat-skyline';
import { createOrbitRings, type OrbitRings, type OrbitRingsOptions } from './orbit-rings';
import { createParticles, type Particles, type ParticlesOptions } from './particles';

export interface GpuObjects {
  flowBackground(o: FlowBackgroundOptions): FlowBackground;
  heatSkyline(o: HeatSkylineOptions): HeatSkyline;
  particles(o: ParticlesOptions): Particles;
  orbitRings(o: OrbitRingsOptions): OrbitRings;
  emblem(o: EmblemOptions): Emblem;
  confetti(o: ConfettiOptions): Confetti;
}

export function bindObjects(ctx: ObjectContext): GpuObjects {
  return {
    flowBackground: (o) => createFlowBackground(ctx, o),
    heatSkyline: (o) => createHeatSkyline(ctx, o),
    particles: (o) => createParticles(ctx, o),
    orbitRings: (o) => createOrbitRings(ctx, o),
    emblem: (o) => createEmblem(ctx, o),
    confetti: (o) => createConfetti(ctx, o),
  };
}

export type * from './confetti';
export type * from './emblem';
export type * from './flow-background';
export type * from './heat-skyline';
export type * from './orbit-rings';
export type * from './particles';
export type { GpuObject, ObjectContext } from './context';
