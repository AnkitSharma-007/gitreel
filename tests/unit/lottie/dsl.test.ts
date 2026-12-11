import { describe, expect, it } from 'vitest';

import {
  animation,
  EASE,
  ellipse,
  fill,
  gradientFill,
  group,
  keys,
  nullLayer,
  prop,
  rgba,
  serialize,
  shape,
  shapeLayer,
  stroke,
  trim,
} from '../../../scripts/lottie/dsl';
import { arc, crescent, roundedPolygon } from '../../../scripts/lottie/geometry';

describe('lottie DSL', () => {
  it('static and keyed properties', () => {
    expect(prop(5)).toEqual({ a: 0, k: 5 });
    const p = prop(keys({ t: 0, v: [0, 0], ease: EASE.outBack }, { t: 10, v: [100, 100] }));
    expect(p).toEqual({
      a: 1,
      k: [
        { t: 0, s: [0, 0], o: { x: [0.34], y: [1.56] }, i: { x: [0.64], y: [1] } },
        { t: 10, s: [100, 100] },
      ],
    });
    // 1D values are wrapped in arrays; hold keys use h: 1.
    expect(prop(keys({ t: 0, v: 1, ease: 'hold' }, { t: 2, v: 3 })).k).toEqual([
      { t: 0, s: [1], h: 1 },
      { t: 2, s: [3] },
    ]);
  });

  it('rejects malformed keyframes and colors', () => {
    expect(() => keys({ t: 0, v: 1 })).toThrow(RangeError);
    expect(() => keys({ t: 5, v: 1 }, { t: 5, v: 2 })).toThrow(RangeError);
    expect(() => rgba('red')).toThrow(RangeError);
    expect(rgba('#FF0000')).toEqual([1, 0, 0, 1]);
  });

  it('gradients add alpha stops only when needed', () => {
    const solid = gradientFill({
      stops: [
        { at: 0, color: '#000000' },
        { at: 1, color: '#FFFFFF' },
      ],
      start: [0, 0],
      end: [1, 0],
    });
    expect((solid.g as { p: number; k: { k: number[] } }).k.k).toHaveLength(8);
    const faded = gradientFill({
      stops: [
        { at: 0, color: '#000000' },
        { at: 1, color: '#FFFFFF', alpha: 0 },
      ],
      start: [0, 0],
      end: [1, 0],
    });
    expect((faded.g as { k: { k: number[] } }).k.k).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 0, 1, 1, 0]);
  });

  it('lists are back to front; groups end with their transform', () => {
    const s = shape('dot', {
      paths: [ellipse([10, 10])],
      trim: trim({}),
      paints: [fill('#000000'), stroke('#FFFFFF', { width: 2 })],
    });
    expect((s.it as { ty: string }[]).map((x) => x.ty)).toEqual(['el', 'tm', 'st', 'fl', 'tr']);
    const g = group('g', [
      shape('a', { paths: [], paints: [] }),
      shape('b', { paths: [], paints: [] }),
    ]);
    expect((g.it as { nm?: string; ty: string }[]).map((x) => x.nm ?? x.ty)).toEqual([
      'b',
      'a',
      'tr',
    ]);
  });

  it('assigns layer indices front-first and resolves parents', () => {
    const json = animation({
      name: 't',
      w: 100,
      h: 100,
      frames: 10,
      layers: [nullLayer({ name: 'back' }), shapeLayer({ name: 'front', parent: 'back' }, [])],
    });
    expect(json.layers.map((l) => [l.nm, l.ind, l.parent])).toEqual([
      ['front', 1, 2],
      ['back', 2, undefined],
    ]);
    expect(json.layers[0]!.ks).toMatchObject({
      p: { a: 0, k: [0, 0, 0] },
      s: { a: 0, k: [100, 100, 100] },
    });
    expect(() =>
      animation({
        name: 't',
        w: 1,
        h: 1,
        frames: 1,
        layers: [shapeLayer({ name: 'x', parent: 'nope' }, [])],
      }),
    ).toThrow(/unknown parent/);
    expect(() =>
      animation({
        name: 't',
        w: 1,
        h: 1,
        frames: 1,
        layers: [nullLayer({ name: 'x' }), nullLayer({ name: 'x' })],
      }),
    ).toThrow(/duplicate/);
  });

  it('serializes compactly with rounded numbers', () => {
    const json = animation({ name: 't', w: 100, h: 100, frames: 10, layers: [] });
    (json as unknown as { extra: number }).extra = 1 / 3;
    expect(serialize(json)).toContain('"extra":0.333');
    (json as unknown as { extra: number }).extra = -0.0001;
    expect(serialize(json)).toContain('"extra":0');
    (json as unknown as { extra: number }).extra = Number.NaN;
    expect(() => serialize(json)).toThrow(RangeError);
  });
});

describe('geometry', () => {
  it('rounds polygon corners with tangent points on the edges', () => {
    const sq = roundedPolygon(
      [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ],
      20,
    );
    expect(sq.v).toHaveLength(8);
    expect(sq.v[0]).toEqual([0, 20]);
    expect(sq.v[1]).toEqual([20, 0]);
    // 90° corner: handle ≈ 0.5523 × radius.
    expect(Math.hypot(...(sq.o![0] as [number, number]))).toBeCloseTo(11.05, 1);
  });

  it('arcs end on the circle and crescents close', () => {
    const a = arc(0, 0, 50, 0, 180);
    expect(a.v).toHaveLength(3);
    expect(a.v[2]![0]).toBeCloseTo(-50);
    const c = crescent(64, 56, 34, -26);
    expect(c.closed).toBe(true);
    for (const p of c.v) expect(Math.hypot(p[0]!, p[1]!)).toBeLessThanOrEqual(64.01);
    expect(() => crescent(10, 5, 100, 0)).toThrow(RangeError);
  });
});
