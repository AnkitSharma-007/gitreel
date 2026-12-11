/**
 * What every GPU object factory receives from the compositor: the logical frame, the
 * user seed, and shared uniforms the compositor keeps current (output px per logical
 * px, for point sizes and anti-aliasing widths).
 */
import { BufferAttribute, BufferGeometry, Vector3, type IUniform } from 'three';

import { rgb } from '../color';
import type { LayoutSpec } from '../../types';

export interface ObjectContext {
  readonly spec: LayoutSpec;
  readonly seed: number;
  /** Shared, live uniforms: `uPx` = output px per logical px (updated on resize). */
  readonly uniforms: { readonly uPx: IUniform<number> };
  /** Shared fullscreen triangle (owned by the compositor: never dispose it). */
  readonly fullscreen: BufferGeometry;
}

/** The common shape of every object factory's result. */
export interface GpuObject<O> {
  /** Add this to your `Scene` (or render it directly with `gpu.render(obj.object)`). */
  readonly object: O;
  /** Free its geometry, material and textures. */
  dispose(): void;
}

/** A display-space colour as a `Vector3` uniform value (no colour management). */
export function vec3(color: string): Vector3 {
  const [r, g, b] = rgb(color);
  return new Vector3(r, g, b);
}

/**
 * A fullscreen triangle (positions in clip space; shaders ignore the camera). The
 * compositor creates one per renderer (`ObjectContext.fullscreen`) and owns it.
 */
export function createFullscreenTriangle(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  return g;
}
