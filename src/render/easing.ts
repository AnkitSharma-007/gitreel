/**
 * Easing and interpolation helpers (plan §5.4 pacing rules). Pure; `t` is normalized
 * to [0, 1] unless stated otherwise.
 */

export type Ease = (t: number) => number;

export const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
export const clamp01 = (v: number): number => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Where `v` sits between `a` and `b`, clamped to [0, 1] (0 when a = b). */
export const invLerp = (a: number, b: number, v: number): number =>
  a === b ? (v >= b ? 1 : 0) : clamp01((v - a) / (b - a));
/** `invLerp` then map to [c, d]. */
export const remap = (a: number, b: number, c: number, d: number, v: number): number =>
  lerp(c, d, invLerp(a, b, v));

export const linear: Ease = (t) => clamp01(t);
export const easeInQuad: Ease = (t) => clamp01(t) ** 2;
export const easeOutQuad: Ease = (t) => 1 - (1 - clamp01(t)) ** 2;
export const easeInOutQuad: Ease = (t) => {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2;
};
export const easeOutCubic: Ease = (t) => 1 - (1 - clamp01(t)) ** 3;
export const easeInOutCubic: Ease = (t) => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
};
/** The Opener counter roll (plan §5.4). */
export const easeOutQuart: Ease = (t) => 1 - (1 - clamp01(t)) ** 4;
/** Entrances (450–700 ms, plan §5.4). */
export const easeOutExpo: Ease = (t) => {
  const x = clamp01(t);
  return x >= 1 ? 1 : 1 - 2 ** (-10 * x);
};
export const easeInExpo: Ease = (t) => {
  const x = clamp01(t);
  return x <= 0 ? 0 : 2 ** (10 * x - 10);
};
/** Overshoot (the archetype title "slams in"). `s` = overshoot amount. */
export const easeOutBack = (t: number, s = 1.70158): number => {
  const x = clamp01(t) - 1;
  return 1 + (s + 1) * x ** 3 + s * x ** 2;
};
export const smoothstep: Ease = (t) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

/**
 * Progress of an animation that starts at `start` and lasts `duration` seconds, at time
 * `t`, eased. 0 before, 1 after.
 */
export function tween(t: number, start: number, duration: number, ease: Ease = linear): number {
  if (duration <= 0) return t >= start ? 1 : 0;
  return ease((t - start) / duration);
}

/** `tween` for item `i` of a staggered group (`stagger` seconds apart, 60–90 ms per §5.4). */
export function stagger(
  t: number,
  start: number,
  duration: number,
  i: number,
  gap: number,
  ease: Ease = linear,
): number {
  return tween(t, start + i * gap, duration, ease);
}

/** Entrance 0→1 then exit 1→0: visible between `enter` and `exit` (seconds). */
export function envelope(
  t: number,
  enter: number,
  exit: number,
  inDur = 0.5,
  outDur = 0.25,
  easeIn: Ease = easeOutExpo,
  easeOut: Ease = easeInQuad,
): number {
  if (t < exit) return tween(t, enter, inDur, easeIn);
  return 1 - tween(t, exit, outDur, easeOut);
}
