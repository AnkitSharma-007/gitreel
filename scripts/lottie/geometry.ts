/**
 * Path helpers for the Lottie DSL: polygons with rounded corners, polylines,
 * circular arcs and a crescent. All coordinates are relative to the shape's group.
 */
import type { PathData, Vec } from './dsl';

const sub = (a: Vec, b: Vec): [number, number] => [a[0]! - b[0]!, a[1]! - b[1]!];
const len = (a: Vec): number => Math.hypot(a[0]!, a[1]!);
const scale = (a: Vec, k: number): [number, number] => [a[0]! * k, a[1]! * k];
const add = (a: Vec, b: Vec): [number, number] => [a[0]! + b[0]!, a[1]! + b[1]!];

/** Open or closed polyline with sharp corners. */
export function polyline(points: readonly Vec[], closed = false): PathData {
  return { v: points, closed };
}

/**
 * Closed polygon whose corners are rounded with radius `r` (clamped to half the
 * shorter adjacent edge). `radii` overrides the radius per corner.
 */
export function roundedPolygon(
  points: readonly Vec[],
  r: number,
  radii?: readonly number[],
): PathData {
  const v: Vec[] = [];
  const i: Vec[] = [];
  const o: Vec[] = [];
  const n = points.length;
  for (let k = 0; k < n; k++) {
    const p = points[k]!;
    const prev = points[(k - 1 + n) % n]!;
    const next = points[(k + 1) % n]!;
    const toPrev = sub(prev, p);
    const toNext = sub(next, p);
    const rk = Math.min(radii?.[k] ?? r, len(toPrev) / 2, len(toNext) / 2);
    if (rk <= 0) {
      v.push(p);
      i.push([0, 0]);
      o.push([0, 0]);
      continue;
    }
    const a = add(p, scale(toPrev, rk / len(toPrev)));
    const b = add(p, scale(toNext, rk / len(toNext)));
    // Circular arc tangent to both edges: interior angle phi, turning angle pi - phi.
    const cos = (toPrev[0] * toNext[0] + toPrev[1] * toNext[1]) / (len(toPrev) * len(toNext));
    const phi = Math.acos(Math.max(-1, Math.min(1, cos)));
    const radius = rk * Math.tan(phi / 2);
    const h = (4 / 3) * Math.tan((Math.PI - phi) / 4) * radius;
    const ha = scale(sub(p, a), h / rk);
    const hb = scale(sub(p, b), h / rk);
    v.push(a);
    i.push([0, 0]);
    o.push(ha);
    v.push(b);
    i.push(hb);
    o.push([0, 0]);
  }
  return { v, i, o, closed: true };
}

/** Regular polygon vertices (first vertex straight up when `rotation` = 0). */
export function regularPoints(sides: number, radius: number, rotation = 0): Vec[] {
  return Array.from({ length: sides }, (_, k) => {
    const a = ((rotation - 90 + (360 / sides) * k) * Math.PI) / 180;
    return [Math.cos(a) * radius, Math.sin(a) * radius];
  });
}

/**
 * Circular arc from angle `a0` to `a1` (degrees, 0 = +x, clockwise on screen since
 * y points down), split into ≤ 90° bezier segments. Returns vertices + tangents.
 */
export function arc(cx: number, cy: number, r: number, a0: number, a1: number): PathData {
  const segs = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 90));
  const step = (a1 - a0) / segs;
  const k = (4 / 3) * Math.tan((step * Math.PI) / 180 / 4);
  const v: Vec[] = [];
  const i: Vec[] = [];
  const o: Vec[] = [];
  for (let s = 0; s <= segs; s++) {
    const a = ((a0 + step * s) * Math.PI) / 180;
    const p: Vec = [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    const tangent: Vec = [-Math.sin(a) * r * k, Math.cos(a) * r * k];
    v.push(p);
    i.push(s === 0 ? [0, 0] : scale(tangent, -1));
    o.push(s === segs ? [0, 0] : tangent);
  }
  return { v, i, o, closed: false };
}

/** Join paths end-to-start into one closed path (shared end/start points are merged). */
export function joinClosed(parts: readonly PathData[]): PathData {
  const v: Vec[] = [];
  const i: Vec[] = [];
  const o: Vec[] = [];
  for (const part of parts) {
    part.v.forEach((p, k) => {
      const last = v.length - 1;
      const pi = part.i?.[k] ?? [0, 0];
      const po = part.o?.[k] ?? [0, 0];
      if (k === 0 && last >= 0 && len(sub(v[last]!, p)) < 0.01) {
        o[last] = po;
        return;
      }
      v.push(p);
      i.push(pi);
      o.push(po);
    });
  }
  // Merge the closing point into the first one if they coincide.
  if (v.length > 1 && len(sub(v[0]!, v[v.length - 1]!)) < 0.01) {
    i[0] = i[i.length - 1]!;
    v.pop();
    i.pop();
    o.pop();
  }
  return { v, i, o, closed: true };
}

/**
 * Crescent: the disc of radius `r` at the origin minus a disc of radius `r2`
 * centered at `(dx, dy)`. Requires the two circles to intersect.
 */
export function crescent(r: number, r2: number, dx: number, dy: number): PathData {
  const d = Math.hypot(dx, dy);
  if (!(d < r + r2 && d > Math.abs(r - r2)))
    throw new RangeError('crescent circles must intersect');
  const base = Math.atan2(dy, dx);
  // Angle (from the outer center) of the intersection points.
  const alpha = Math.acos((r * r + d * d - r2 * r2) / (2 * r * d));
  // Same from the inner center.
  const beta = Math.acos((r2 * r2 + d * d - r * r) / (2 * r2 * d));
  const deg = (x: number) => (x * 180) / Math.PI;
  // Outer arc the long way round (away from the inner disc), P1 → P2.
  const outer = arc(0, 0, r, deg(base + alpha), deg(base - alpha) + 360);
  // Inner arc back from P2 to P1 through the side facing the outer center.
  const inner = arc(dx, dy, r2, deg(base + Math.PI + beta), deg(base + Math.PI - beta));
  return joinClosed([outer, inner]);
}

/** A flame outline with its base at `y = 0.86·h/2` and the tip leaning right. */
export function flamePath(h: number): PathData {
  const k = h / 400;
  const P = (x: number, y: number): Vec => [x * k, y * k];
  return {
    closed: true,
    v: [P(28, -205), P(132, 12), P(0, 178), P(-136, 30), P(-82, -96), P(-44, -36)],
    i: [P(-6, -22), P(-6, -112), P(84, 0), P(0, 92), P(-26, 46), P(-24, 2)],
    o: [P(46, 66), P(6, 98), P(-84, 0), P(0, -62), P(12, 14), P(10, -86)],
  };
}
