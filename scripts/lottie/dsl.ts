/**
 * A small typed DSL that emits Lottie JSON (Bodymovin schema 5.x) for GitReel's
 * motion-graphic assets (plan §5.10). It covers exactly what the assets need:
 *
 * - shape layers, null layers and precomp layers (+ precomp assets);
 * - shapes: ellipse, rect, star / polygon, bezier path;
 * - paints: solid fill / stroke, linear / radial gradient fill / stroke, dashes;
 * - modifiers: trim paths ("draw-on") and repeaters;
 * - transform keyframes with cubic-bezier easing (and hold keys).
 *
 * Deliberately absent: raster images, expressions, fonts and text layers (text is
 * drawn by the type layer), masks (not needed so far).
 *
 * **Ordering convention:** everything is listed *back to front* (painter's order):
 * the first layer / group / paint you pass is drawn first, i.e. at the bottom.
 * The serializer reverses lists into Lottie's front-first order.
 *
 * Units: frames (30 fps) for time, artboard px for space, degrees for rotation,
 * percent for scale / opacity / trim.
 */

// ── Values & keyframes ──────────────────────────────────────────────

export type Vec = readonly number[];

/** CSS-style cubic-bezier control points `[x1, y1, x2, y2]`, or `'hold'` (step). */
export type Ease = readonly [number, number, number, number] | 'hold';

/** Easing presets used by the motion language (style board §Motion). */
export const EASE = {
  linear: [0, 0, 1, 1],
  /** Entrances: fast start, long settle (plan §5.4 "easeOutExpo"). */
  outExpo: [0.16, 1, 0.3, 1],
  outQuart: [0.25, 1, 0.5, 1],
  /** Pops with a little overshoot (badge parts, icons). */
  outBack: [0.34, 1.56, 0.64, 1],
  /** Gentler overshoot for large plates. */
  outBackSoft: [0.3, 1.3, 0.6, 1],
  /** Loops (flicker, breathing). */
  inOut: [0.65, 0, 0.35, 1],
  /** Stamp-down / exits. */
  in: [0.55, 0, 0.9, 0.4],
  hold: 'hold',
} as const satisfies Record<string, Ease>;

export interface Key<T> {
  /** Frame. */
  t: number;
  v: T;
  /** Easing of the segment that *starts* at this key (default `outExpo`). */
  ease?: Ease;
}

/** An animated value. Before the first key / after the last, the value holds. */
export class Keys<T> {
  constructor(readonly keys: readonly Key<T>[]) {
    if (keys.length < 2) throw new RangeError('Keys need at least two keyframes');
    for (let i = 1; i < keys.length; i++) {
      if (!(keys[i]!.t > keys[i - 1]!.t)) throw new RangeError('keyframe times must increase');
    }
  }
}

export function keys<T>(...k: Key<T>[]): Keys<T> {
  return new Keys(k);
}

export type Value<T> = T | Keys<T>;

/** Lottie animatable property: `{ a: 0, k }` or `{ a: 1, k: keyframes[] }`. */
export interface LottieProp {
  a: 0 | 1;
  k: unknown;
}

function easeOf(e: Ease | undefined): Record<string, unknown> {
  const ease = e ?? EASE.outExpo;
  if (ease === 'hold') return { h: 1 };
  const [x1, y1, x2, y2] = ease;
  return { o: { x: [x1], y: [y1] }, i: { x: [x2], y: [y2] } };
}

/** Build a property from a static or keyed value. `map` converts each value. */
export function prop<T>(v: Value<T>, map: (x: T) => unknown = (x) => x): LottieProp {
  if (v instanceof Keys) {
    const ks = v.keys;
    return {
      a: 1,
      k: ks.map((key, i) => {
        const mapped = map(key.v);
        const s = Array.isArray(mapped) ? mapped : typeof mapped === 'number' ? [mapped] : [mapped];
        return i === ks.length - 1 ? { t: key.t, s } : { t: key.t, s, ...easeOf(key.ease) };
      }),
    };
  }
  return { a: 0, k: map(v) };
}

// ── Colors ──────────────────────────────────────────────────────────

/** `#RRGGBB` → Lottie `[r, g, b, 1]` in 0–1. */
export function rgba(hex: string): [number, number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new RangeError(`not a #RRGGBB color: ${hex}`);
  const n = parseInt(m[1]!, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
}

export interface Stop {
  /** 0–1 along the gradient. */
  at: number;
  color: string;
  /** 0–1, default 1. */
  alpha?: number;
}

function gradientData(stops: readonly Stop[]): { p: number; k: LottieProp } {
  if (stops.length < 2) throw new RangeError('a gradient needs at least two stops');
  const k: number[] = [];
  for (const s of stops) {
    const [r, g, b] = rgba(s.color);
    k.push(s.at, r, g, b);
  }
  if (stops.some((s) => (s.alpha ?? 1) < 1)) for (const s of stops) k.push(s.at, s.alpha ?? 1);
  return { p: stops.length, k: { a: 0, k } };
}

// ── Transforms ──────────────────────────────────────────────────────

export interface TransformSpec {
  /** Position. */
  p?: Value<Vec>;
  /** Anchor point. */
  a?: Value<Vec>;
  /** Scale, percent `[sx, sy]`. */
  s?: Value<Vec>;
  /** Rotation, degrees. */
  r?: Value<number>;
  /** Opacity, percent. */
  o?: Value<number>;
}

const pad3 = (v: Vec): number[] => (v.length >= 3 ? [...v] : [v[0] ?? 0, v[1] ?? 0, 0]);
const pad3s = (v: Vec): number[] => (v.length >= 3 ? [...v] : [v[0] ?? 100, v[1] ?? 100, 100]);

function layerKs(t: TransformSpec = {}): Record<string, LottieProp> {
  return {
    o: prop(t.o ?? 100),
    r: prop(t.r ?? 0),
    p: prop(t.p ?? [0, 0], pad3),
    a: prop(t.a ?? [0, 0], pad3),
    s: prop(t.s ?? [100, 100], pad3s),
  };
}

function groupTr(t: TransformSpec = {}): Record<string, unknown> {
  return {
    ty: 'tr',
    p: prop(t.p ?? [0, 0]),
    a: prop(t.a ?? [0, 0]),
    s: prop(t.s ?? [100, 100]),
    r: prop(t.r ?? 0),
    o: prop(t.o ?? 100),
    sk: { a: 0, k: 0 },
    sa: { a: 0, k: 0 },
  };
}

// ── Shapes ──────────────────────────────────────────────────────────

/** A shape item (Lottie `shapes[]` / `it[]` entry). */
export interface ShapeItem {
  ty: string;
  [k: string]: unknown;
}

export function ellipse(size: Value<Vec>, p: Value<Vec> = [0, 0]): ShapeItem {
  return { ty: 'el', d: 1, p: prop(p), s: prop(size) };
}

export function rect(
  size: Value<Vec>,
  opts: { p?: Value<Vec>; r?: Value<number> } = {},
): ShapeItem {
  return { ty: 'rc', d: 1, p: prop(opts.p ?? [0, 0]), s: prop(size), r: prop(opts.r ?? 0) };
}

export interface StarSpec {
  points: number;
  outer: Value<number>;
  inner: Value<number>;
  /** Corner roundness, percent. */
  outerRound?: number;
  innerRound?: number;
  /** Degrees; 0 puts the first point straight up. */
  rotation?: Value<number>;
  p?: Value<Vec>;
}

export function star(s: StarSpec): ShapeItem {
  return {
    ty: 'sr',
    sy: 1,
    d: 1,
    pt: prop(s.points),
    p: prop(s.p ?? [0, 0]),
    r: prop(s.rotation ?? 0),
    or: prop(s.outer),
    os: prop(s.outerRound ?? 0),
    ir: prop(s.inner),
    is: prop(s.innerRound ?? 0),
  };
}

export function polygon(s: Omit<StarSpec, 'inner' | 'innerRound'>): ShapeItem {
  return {
    ty: 'sr',
    sy: 2,
    d: 1,
    pt: prop(s.points),
    p: prop(s.p ?? [0, 0]),
    r: prop(s.rotation ?? 0),
    or: prop(s.outer),
    os: prop(s.outerRound ?? 0),
  };
}

/** A bezier path. `i` / `o` are tangents relative to each vertex. */
export interface PathData {
  v: readonly Vec[];
  i?: readonly Vec[];
  o?: readonly Vec[];
  closed: boolean;
}

function pathValue(d: PathData): Record<string, unknown> {
  const zero = d.v.map(() => [0, 0]);
  return {
    c: d.closed,
    v: d.v.map((p) => [...p]),
    i: (d.i ?? zero).map((p) => [...p]),
    o: (d.o ?? zero).map((p) => [...p]),
  };
}

export function path(d: PathData): ShapeItem {
  return { ty: 'sh', d: 1, ks: { a: 0, k: pathValue(d) } };
}

// ── Paints & modifiers ──────────────────────────────────────────────

export function fill(color: string, opacity: Value<number> = 100): ShapeItem {
  return { ty: 'fl', c: { a: 0, k: rgba(color) }, o: prop(opacity), r: 1, bm: 0 };
}

export interface StrokeOpts {
  width: Value<number>;
  opacity?: Value<number>;
  /** Default `round`. */
  cap?: 'butt' | 'round' | 'square';
  /** Default `round`. */
  join?: 'miter' | 'round' | 'bevel';
  /** `[dash, gap]` (+ optional animated offset). */
  dash?: { dash: number; gap: number; offset?: Value<number> };
}

const CAP = { butt: 1, round: 2, square: 3 } as const;
const JOIN = { miter: 1, round: 2, bevel: 3 } as const;

function strokeFields(o: StrokeOpts): Record<string, unknown> {
  const f: Record<string, unknown> = {
    o: prop(o.opacity ?? 100),
    w: prop(o.width),
    lc: CAP[o.cap ?? 'round'],
    lj: JOIN[o.join ?? 'round'],
    ml: 4,
    bm: 0,
  };
  if (o.dash) {
    f.d = [
      { n: 'd', nm: 'dash', v: { a: 0, k: o.dash.dash } },
      { n: 'g', nm: 'gap', v: { a: 0, k: o.dash.gap } },
      { n: 'o', nm: 'offset', v: prop(o.dash.offset ?? 0) },
    ];
  }
  return f;
}

export function stroke(color: string, o: StrokeOpts): ShapeItem {
  return { ty: 'st', c: { a: 0, k: rgba(color) }, ...strokeFields(o) };
}

export interface GradientSpec {
  stops: readonly Stop[];
  start: Vec;
  end: Vec;
  /** Default `linear`. For `radial`, `start` is the center and `end` a point on the rim. */
  type?: 'linear' | 'radial';
  opacity?: Value<number>;
}

function gradientFields(g: GradientSpec): Record<string, unknown> {
  return {
    t: g.type === 'radial' ? 2 : 1,
    g: gradientData(g.stops),
    s: { a: 0, k: [...g.start] },
    e: { a: 0, k: [...g.end] },
    ...(g.type === 'radial' ? { h: { a: 0, k: 0 }, a: { a: 0, k: 0 } } : {}),
  };
}

export function gradientFill(g: GradientSpec): ShapeItem {
  return { ty: 'gf', o: prop(g.opacity ?? 100), r: 1, bm: 0, ...gradientFields(g) };
}

export function gradientStroke(g: GradientSpec, o: StrokeOpts): ShapeItem {
  return {
    ty: 'gs',
    ...gradientFields(g),
    ...strokeFields({ ...o, opacity: o.opacity ?? g.opacity }),
  };
}

export interface TrimSpec {
  start?: Value<number>;
  end?: Value<number>;
  /** Degrees. */
  offset?: Value<number>;
}

export function trim(t: TrimSpec): ShapeItem {
  return {
    ty: 'tm',
    s: prop(t.start ?? 0),
    e: prop(t.end ?? 100),
    o: prop(t.offset ?? 0),
    m: 1,
  };
}

export interface RepeaterSpec {
  copies: number;
  offset?: number;
  /** Transform applied cumulatively per copy. */
  step: TransformSpec;
  /** Opacity of the first / last copy, percent. */
  startOpacity?: number;
  endOpacity?: number;
}

export function repeater(r: RepeaterSpec): ShapeItem {
  const tr = groupTr(r.step);
  delete tr.o;
  delete tr.sk;
  delete tr.sa;
  return {
    ty: 'rp',
    c: { a: 0, k: r.copies },
    o: { a: 0, k: r.offset ?? 0 },
    m: 1,
    tr: { ...tr, so: { a: 0, k: r.startOpacity ?? 100 }, eo: { a: 0, k: r.endOpacity ?? 100 } },
  };
}

// ── Groups ──────────────────────────────────────────────────────────

export interface ShapeSpec {
  /** Geometry (ellipse / rect / star / polygon / path). */
  paths: readonly ShapeItem[];
  /** Optional trim applied to `paths`. */
  trim?: ShapeItem;
  /** Paints, back to front (e.g. `[fill, stroke]` → stroke on top). */
  paints: readonly ShapeItem[];
  /** Optional repeater that repeats the painted geometry. */
  repeater?: ShapeItem;
  transform?: TransformSpec;
}

/** A painted shape: one group with geometry, an optional trim, paints and transform. */
export function shape(name: string, s: ShapeSpec): ShapeItem {
  const it: unknown[] = [...s.paths];
  if (s.trim) it.push(s.trim);
  it.push(...[...s.paints].reverse());
  if (s.repeater) it.push(s.repeater);
  it.push(groupTr(s.transform));
  return { ty: 'gr', nm: name, np: s.paths.length, it };
}

/** A container group of shapes / groups, listed back to front. */
export function group(
  name: string,
  children: readonly ShapeItem[],
  transform?: TransformSpec,
  rep?: ShapeItem,
): ShapeItem {
  const it: unknown[] = [...children].reverse();
  if (rep) it.push(rep);
  it.push(groupTr(transform));
  return { ty: 'gr', nm: name, it };
}

// ── Layers & animations ─────────────────────────────────────────────

export interface LayerTiming {
  /** In / out frames (default: the whole animation). */
  ip?: number;
  op?: number;
  /** Start time offset (precomps: precomp frame 0 plays at `st`). */
  st?: number;
}

export interface LayerSpec extends LayerTiming {
  name: string;
  transform?: TransformSpec;
  /** Name of a layer (in the same composition) to parent to. */
  parent?: string;
}

interface PendingLayer {
  spec: LayerSpec;
  body: Record<string, unknown>;
}

export type Layer = PendingLayer;

export function shapeLayer(spec: LayerSpec, shapes: readonly ShapeItem[]): Layer {
  return { spec, body: { ty: 4, shapes: [...shapes].reverse() } };
}

export function nullLayer(spec: LayerSpec): Layer {
  return { spec, body: { ty: 3 } };
}

export function precompLayer(spec: LayerSpec & { refId: string; w: number; h: number }): Layer {
  return { spec, body: { ty: 0, refId: spec.refId, w: spec.w, h: spec.h } };
}

export interface Precomp {
  id: string;
  layers: readonly Layer[];
}

/** Serialize layers listed back to front into Lottie's front-first array. */
function serializeLayers(layers: readonly Layer[], op: number): Record<string, unknown>[] {
  const front = [...layers].reverse();
  const index = new Map<string, number>();
  front.forEach((l, i) => {
    if (index.has(l.spec.name)) throw new Error(`duplicate layer name: ${l.spec.name}`);
    index.set(l.spec.name, i + 1);
  });
  return front.map((l, i) => {
    const s = l.spec;
    const out: Record<string, unknown> = {
      ddd: 0,
      ind: i + 1,
      ...l.body,
      nm: s.name,
      sr: 1,
      ks: layerKs(s.transform),
      ao: 0,
      ip: s.ip ?? 0,
      op: s.op ?? op,
      st: s.st ?? 0,
      bm: 0,
    };
    if (s.parent) {
      const p = index.get(s.parent);
      if (p == null) throw new Error(`unknown parent layer: ${s.parent}`);
      out.parent = p;
    }
    return out;
  });
}

export interface AnimationSpec {
  name: string;
  w: number;
  h: number;
  /** Total frames (`op`). */
  frames: number;
  fps?: number;
  /** Layers, back to front. */
  layers: readonly Layer[];
  precomps?: readonly Precomp[];
}

export interface LottieJson {
  v: string;
  fr: number;
  ip: number;
  op: number;
  w: number;
  h: number;
  nm: string;
  ddd: 0;
  assets: Record<string, unknown>[];
  layers: Record<string, unknown>[];
  markers: unknown[];
}

/** Bodymovin version string written into every file. */
export const BODYMOVIN_VERSION = '5.7.4';

export function animation(a: AnimationSpec): LottieJson {
  return {
    v: BODYMOVIN_VERSION,
    fr: a.fps ?? 30,
    ip: 0,
    op: a.frames,
    w: a.w,
    h: a.h,
    nm: a.name,
    ddd: 0,
    assets: (a.precomps ?? []).map((p) => ({
      id: p.id,
      nm: p.id,
      fr: a.fps ?? 30,
      layers: serializeLayers(p.layers, a.frames),
    })),
    layers: serializeLayers(a.layers, a.frames),
    markers: [],
  };
}

/** Compact, deterministic JSON with numbers rounded to 3 decimals. */
export function serialize(json: LottieJson): string {
  return JSON.stringify(json, (_k, v: unknown) => {
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new RangeError('non-finite number in Lottie output');
      const r = Math.round(v * 1000) / 1000;
      return Object.is(r, -0) ? 0 : r;
    }
    return v;
  });
}
