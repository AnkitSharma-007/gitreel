/**
 * Heat-skyline geometry and camera math, three-free (plan §5.4 scene 2). The GPU object
 * (`heat-skyline.ts`) builds its bars and camera from these numbers. A scene's 2D layer
 * can use the same pose + `projectPoint()` to place a callout over a bar, in logical px,
 * with no access to the GPU.
 *
 * World units: one day cell = 1 unit; y is up; bars stand on y = 0. The grid is centred
 * on the origin.
 */

export type SkylineArrangement = 'months' | 'strip';

export type Vec3 = readonly [number, number, number];

export interface SkylineDay {
  /** Index into `calendar.counts` (0 = Jan 1). */
  index: number;
  month: number;
  weekday: number;
  /** Bar base centre. */
  x: number;
  z: number;
  /** Full-grown bar height. */
  height: number;
  level: number;
  count: number;
}

export interface SkylineGeometry {
  arrangement: SkylineArrangement;
  days: readonly SkylineDay[];
  /** Index of the busiest day (first on ties), or -1 for an empty year. */
  peakIndex: number;
  /** Base centre of each month block (12 entries). */
  monthCenters: readonly Vec3[];
  /** Axis-aligned bounds of the full-grown skyline. */
  min: Vec3;
  max: Vec3;
  maxHeight: number;
}

export interface SkylineLayoutOptions {
  counts: readonly number[];
  levels: readonly number[];
  /** The calendar year (for weekdays and month lengths). */
  year: number;
  arrangement: SkylineArrangement;
  /** Tallest bar (world units). Default 6. */
  maxHeight?: number;
}

/** Bar footprint relative to its cell. */
export const BAR_FOOTPRINT = 0.78;
/** Gap between month blocks ('months' arrangement), in cells. */
export const MONTH_GAP = 1.6;
/** Height of a zero-contribution day (a flat tile). */
export const ZERO_HEIGHT = 0.06;

const MONTH_DAYS = (year: number) => {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
};

/** Weekday (0 = Sunday) of Jan 1 of `year`. */
export function jan1Weekday(year: number): number {
  return new Date(Date.UTC(year, 0, 1)).getUTCDay();
}

/** Bar height for a day's count (log scale, so one huge day doesn't flatten the year). */
export function barHeight(count: number, maxCount: number, maxHeight: number): number {
  if (!(count > 0) || !(maxCount > 0)) return ZERO_HEIGHT;
  const k = Math.log1p(count) / Math.log1p(maxCount);
  return 0.35 + (maxHeight - 0.35) * k;
}

export function skylineLayout(o: SkylineLayoutOptions): SkylineGeometry {
  const maxHeight = o.maxHeight ?? 6;
  const monthDays = MONTH_DAYS(o.year);
  const first = jan1Weekday(o.year);
  const n = o.counts.length;
  let maxCount = 0;
  let peakIndex = -1;
  for (let i = 0; i < n; i++) {
    const c = o.counts[i]!;
    if (c > maxCount) {
      maxCount = c;
      peakIndex = i;
    }
  }

  const raw: SkylineDay[] = [];
  let month = 0;
  let dom = 0; // day of month, 0-based
  // First weekday of each month.
  const monthStartDow: number[] = [];
  let acc = 0;
  for (let m = 0; m < 12; m++) {
    monthStartDow.push((first + acc) % 7);
    acc += monthDays[m]!;
  }
  const blockW = 6; // weeks per month block
  const blockD = 7; // weekdays per block
  for (let i = 0; i < n; i++) {
    while (month < 11 && dom >= monthDays[month]!) {
      dom -= monthDays[month]!;
      month++;
    }
    const weekday = (first + i) % 7;
    let x: number;
    let z: number;
    if (o.arrangement === 'strip') {
      x = Math.floor((first + i) / 7);
      z = weekday;
    } else {
      const week = Math.floor((monthStartDow[month]! + dom) / 7);
      const col = month % 3;
      const row = Math.floor(month / 3);
      x = col * (blockW + MONTH_GAP) + week;
      z = row * (blockD + MONTH_GAP) + weekday;
    }
    raw.push({
      index: i,
      month,
      weekday,
      x,
      z,
      height: barHeight(o.counts[i]!, maxCount, maxHeight),
      level: Math.max(0, Math.min(4, o.levels[i] ?? 0)),
      count: o.counts[i]!,
    });
    dom++;
  }

  // Centre the grid on the origin.
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const d of raw) {
    minX = Math.min(minX, d.x);
    maxX = Math.max(maxX, d.x);
    minZ = Math.min(minZ, d.z);
    maxZ = Math.max(maxZ, d.z);
  }
  if (!raw.length) minX = maxX = minZ = maxZ = 0;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const days = raw.map((d) => ({ ...d, x: d.x - cx, z: d.z - cz }));

  const monthCenters: Vec3[] = [];
  for (let m = 0; m < 12; m++) {
    const ds = days.filter((d) => d.month === m);
    if (!ds.length) {
      monthCenters.push([0, 0, 0]);
      continue;
    }
    const xs = ds.map((d) => d.x);
    const zs = ds.map((d) => d.z);
    monthCenters.push([
      (Math.min(...xs) + Math.max(...xs)) / 2,
      0,
      (Math.min(...zs) + Math.max(...zs)) / 2,
    ]);
  }
  const top = days.reduce((h, d) => Math.max(h, d.height), 0);
  return {
    arrangement: o.arrangement,
    days,
    peakIndex,
    monthCenters,
    min: [minX - cx - 0.5, 0, minZ - cz - 0.5],
    max: [maxX - cx + 0.5, top, maxZ - cz + 0.5],
    maxHeight,
  };
}

// ── Camera ────────────────────────────────────────────────────────────

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  /** Vertical field of view, degrees. */
  fov: number;
}

export interface SkylinePoseInput {
  /** Month in focus (fractional: 2.5 = halfway from March to April). */
  month: number;
  /** 0 = close on the focused month, 1 = the whole year in frame. */
  reveal: number;
  /** Frame aspect (w / h). */
  aspect: number;
  /** Extra orbit around the y axis, radians. Default 0. */
  orbit?: number;
}

export const SKYLINE_FOV = 35;

const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const smooth = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

function focusMonth(g: SkylineGeometry, month: number): Vec3 {
  const m = Math.min(11, Math.max(0, month));
  const a = Math.floor(m);
  const b = Math.min(11, a + 1);
  return lerp3(g.monthCenters[a]!, g.monthCenters[b]!, m - a);
}

/**
 * The camera for a skyline at a dolly/reveal state. Portrait ('months'): a top-down
 * tilt. Landscape ('strip'): side-on. The wide shot fits the whole year in frame.
 */
export function skylinePose(g: SkylineGeometry, p: SkylinePoseInput): CameraPose {
  const fovRad = (SKYLINE_FOV * Math.PI) / 180;
  const tanV = Math.tan(fovRad / 2);
  const tanH = tanV * p.aspect;
  const spanX = g.max[0] - g.min[0];
  const spanZ = g.max[2] - g.min[2];
  const h = g.maxHeight;
  const reveal = smooth(p.reveal);
  const focus = focusMonth(g, p.month);
  let closeOff: Vec3;
  let wideOff: Vec3;
  if (g.arrangement === 'months') {
    // Tilted top-down: the depth (z) runs up the portrait frame.
    const wideDist = Math.max(spanX / 2 / tanH, (spanZ * 0.62) / 2 / tanV) * 1.18 + h;
    wideOff = [0, wideDist * 0.84, wideDist * 0.54];
    closeOff = [0, 13, 9];
  } else {
    const wideDist = Math.max(spanX / 2 / tanH, (spanZ + h) / 2 / tanV) * 1.1 + spanZ;
    wideOff = [0, wideDist * 0.42, wideDist * 0.92];
    closeOff = [0, 5.5, 12];
  }
  const target = lerp3([focus[0], h * 0.3, focus[2]], [0, h * 0.15, 0], reveal);
  let off = lerp3(closeOff, wideOff, reveal);
  const orbit = p.orbit ?? 0;
  if (orbit) {
    const c = Math.cos(orbit);
    const s = Math.sin(orbit);
    off = [off[0] * c + off[2] * s, off[1], -off[0] * s + off[2] * c];
  }
  return {
    position: [target[0] + off[0], target[1] + off[1], target[2] + off[2]],
    target,
    fov: SKYLINE_FOV,
  };
}

/**
 * Project a world point through a pose to logical px (`w × h` frame, y down). Returns
 * null behind the camera. Matches three's PerspectiveCamera + lookAt (up = +y).
 */
export function projectPoint(
  pose: CameraPose,
  point: Vec3,
  w: number,
  h: number,
): { x: number; y: number; depth: number } | null {
  const [px, py, pz] = pose.position;
  const [tx, ty, tz] = pose.target;
  let fx = tx - px;
  let fy = ty - py;
  let fz = tz - pz;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  // right = f × up(0,1,0)
  let rx = -fz;
  const ry = 0;
  let rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl;
  rz /= rl;
  // up' = right × f
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;
  const dx = point[0] - px;
  const dy = point[1] - py;
  const dz = point[2] - pz;
  const depth = dx * fx + dy * fy + dz * fz;
  if (depth <= 1e-6) return null;
  const tanV = Math.tan((pose.fov * Math.PI) / 360);
  const aspect = w / h;
  const ndcX = (dx * rx + dy * ry + dz * rz) / depth / (tanV * aspect);
  const ndcY = (dx * ux + dy * uy + dz * uz) / depth / tanV;
  return { x: ((ndcX + 1) / 2) * w, y: ((1 - ndcY) / 2) * h, depth };
}
