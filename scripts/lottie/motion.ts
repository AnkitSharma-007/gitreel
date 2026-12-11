/**
 * The GitReel motion language as reusable building blocks (style board §Motion):
 *
 * - **Seed:** every asset starts from a bright seed on frame 0 (never blank), which
 *   flashes out as the shape snaps in. Snap on hits.
 * - **Pop:** parts scale in with a small overshoot (`outBack`, 14 frames ≈ 467 ms).
 * - **Draw-on:** outlines and strokes are drawn with trim paths (`outExpo`).
 * - **Stagger:** consecutive parts start 2 frames (≈ 67 ms) apart.
 * - **Spark:** a ray burst and twinkles punctuate the landing, then everything holds.
 */
import {
  EASE,
  type Ease,
  type Key,
  keys,
  type Keys,
  type Layer,
  path,
  precompLayer,
  type Precomp,
  repeater,
  shape,
  shapeLayer,
  star,
  stroke,
  fill,
  trim,
  type ShapeItem,
  type Vec,
  ellipse,
} from './dsl';

export const FPS = 30;
/** Frames between staggered parts (≈ 67 ms; plan §5.4 asks for 60–90 ms). */
export const STAGGER = 2;
/** Default entrance length in frames (≈ 467 ms). */
export const POP = 14;

/** Scale keys `from` → 100 % between `at` and `at + dur`. */
export function popScale(
  at: number,
  opts: { dur?: number; from?: number; ease?: Ease } = {},
): Keys<Vec> {
  const from = opts.from ?? 0;
  return keys<Vec>(
    { t: at, v: [from, from], ease: opts.ease ?? EASE.outBack },
    { t: at + (opts.dur ?? POP), v: [100, 100] },
  );
}

/** Scale keys that grow along one axis only (e.g. bars rising from their base). */
export function riseScale(at: number, axis: 'x' | 'y' = 'y', dur = POP): Keys<Vec> {
  return keys<Vec>(
    { t: at, v: axis === 'y' ? [100, 0] : [0, 100], ease: EASE.outBack },
    { t: at + dur, v: [100, 100] },
  );
}

/** Generic two-key tween. */
export function tween<T>(
  at: number,
  dur: number,
  from: T,
  to: T,
  ease: Ease = EASE.outExpo,
): Keys<T> {
  return keys<T>({ t: at, v: from, ease }, { t: at + dur, v: to });
}

/** Multi-key helper: `[[t, v, ease?], …]`. */
export function track<T>(...k: [number, T, Ease?][]): Keys<T> {
  return keys<T>(...k.map(([t, v, ease]): Key<T> => ({ t, v, ...(ease ? { ease } : {}) })));
}

/** Trim that draws a path on from 0 → 100 %. */
export function drawOn(at: number, dur = 18, ease: Ease = EASE.outExpo): ShapeItem {
  return trim({ end: tween(at, dur, 0, 100, ease) });
}

/** Trim that draws outward from the middle of a path. */
export function drawFromCenter(at: number, dur = 16): ShapeItem {
  return trim({ start: tween(at, dur, 50, 0), end: tween(at, dur, 50, 100) });
}

/** The frame-0 seed: a bright disc that flashes out as the asset snaps in. */
export function seedFlash(center: Vec, color: string, r = 44, dur = 9): Layer {
  return shapeLayer({ name: 'seed', op: dur + 1, transform: { p: center } }, [
    shape('seed', {
      paths: [ellipse([r * 2, r * 2])],
      paints: [fill(color)],
      transform: {
        s: tween(0, dur, [100, 100] as Vec, [520, 520] as Vec, EASE.outQuart),
        o: tween(0, dur, 100, 0, EASE.outQuart),
      },
    }),
  ]);
}

export interface BurstSpec {
  at: number;
  center: Vec;
  color: string;
  /** Rays start at `inner` and end at `outer` (px from center). */
  inner: number;
  outer: number;
  count?: number;
  width?: number;
  /** Rotation of the first ray, degrees. */
  rotation?: number;
}

/** Ray burst (repeater): rays shoot out and vanish within ~14 frames. */
export function rayBurst(name: string, b: BurstSpec): Layer {
  const count = b.count ?? 8;
  return shapeLayer(
    { name, ip: b.at, op: b.at + 15, transform: { p: b.center, r: b.rotation ?? 0 } },
    [
      shape('ray', {
        paths: [
          path({
            v: [
              [0, -b.inner],
              [0, -b.outer],
            ],
            closed: false,
          }),
        ],
        trim: trim({
          end: tween(b.at, 7, 0, 100, EASE.outQuart),
          start: tween(b.at + 4, 10, 0, 100, EASE.outQuart),
        }),
        // Butt caps: a collapsed trim (start = end) must draw nothing, not a dot.
        paints: [stroke(b.color, { width: b.width ?? 14, cap: 'butt' })],
        repeater: repeater({ copies: count, step: { r: 360 / count } }),
      }),
    ],
  );
}

/** Precomp id of the shared twinkle (a 4-point star that pops and turns). */
export const TWINKLE_ID = 'twinkle';
const TWINKLE_SIZE = 200;

export function twinklePrecomp(color: string): Precomp {
  return {
    id: TWINKLE_ID,
    layers: [
      shapeLayer({ name: 'twinkle', transform: { p: [TWINKLE_SIZE / 2, TWINKLE_SIZE / 2] } }, [
        shape('star4', {
          paths: [star({ points: 4, outer: 90, inner: 20, outerRound: 0, innerRound: 0 })],
          paints: [fill(color)],
          transform: {
            s: popScale(0, { dur: 12 }),
            r: tween(0, 16, -45, 0, EASE.outExpo),
          },
        }),
      ]),
    ],
  };
}

/** One twinkle instance, starting at frame `at`. `size` is percent of 200 px. */
export function twinkle(name: string, at: number, p: Vec, size: number): Layer {
  return precompLayer({
    name,
    refId: TWINKLE_ID,
    w: TWINKLE_SIZE,
    h: TWINKLE_SIZE,
    ip: at,
    st: at,
    transform: { p, a: [TWINKLE_SIZE / 2, TWINKLE_SIZE / 2], s: [size, size] },
  });
}
