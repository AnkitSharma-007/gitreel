/**
 * Scene 2 · Heatwave (5.0–11.0 s, plan §5.4).
 *
 * - **In:** the zoom-blur transition lands on the 5.0 s drop (compositor, P10).
 * - **L0 (GPU):** the year as a 3D heat skyline (365 instanced bars, height = count,
 *   emissive = heat level). Portrait: 3×4 month blocks under a top-down tilt; landscape:
 *   the 53×7 strip, side-on. The camera sweeps one month per sixteenth (0.5–1.875 s
 *   local), then pulls back (1.625 s) and lands on the whole year exactly at 8.5 s; the
 *   peak bar ignites (bloom) on that beat. While the camera is close, a scrim under the
 *   kicker and headline keeps the bars from running through the type.
 * - **Type:** kicker + headline; at the reveal the peak-day callout (projected onto the
 *   peak bar), the peak-month label and the caption. Final state from 3.95 s local.
 * - **Tier C:** a 2D calendar in the same arrangement whose months light up one by one
 *   while a 2D "camera" follows them, then pulls back; the peak cell ignites.
 */
import { clamp01, easeInOutCubic, easeOutCubic, easeOutExpo, lerp, tween } from '../easing';
import { safeRect } from '../layout';
import { iconAsset, lottieFrame, lottieMeta } from '../lottie/assets';
import { mixHex, withAlpha } from '../palette';
import { drawFitText, fillRoundRect, roundRect, strokeRoundRect } from '../primitives';
import { CUES, SCENES } from '../timeline';
import type {
  Ctx2D,
  GpuHandle,
  LayoutSpec,
  Rect,
  RenderInput,
  SceneLayout,
  SceneModule,
} from '../types';
import type { FlowBackground, HeatSkyline } from '../gpu/objects';
import { projectPoint, skylineLayout, skylinePose } from '../gpu/objects/skyline-layout';
import { clampRect, glow, jan1Dow, paintFlow, rect, rise, scrim, slotsOf } from './_shared/a-kit';

const START = SCENES.full.find((s) => s.id === 'heatwave')!.start;

/** Scene-local timing (seconds). */
export const HEATWAVE_TIMING = Object.freeze({
  kickerIn: 0.1,
  headlineIn: 0.3,
  /** Camera on January. */
  dollyStart: 0.5,
  /** One month per sixteenth (0.125 s). */
  monthStep: 0.125,
  /** Pull-back starts once December is in focus… */
  pullBack: 0.5 + 11 * 0.125,
  /** …and lands on the whole year on the 8.5 s cue. */
  reveal: CUES.skylineReveal - START,
  /** 0.3 s before the reveal. */
  peakMonthIn: CUES.skylineReveal - START - 0.3,
  calloutIn: CUES.skylineReveal - START,
  captionIn: CUES.skylineReveal - START,
});

/** Month in focus (fractional) at `t`. */
export function heatwaveMonth(t: number): number {
  const T = HEATWAVE_TIMING;
  return Math.min(11, Math.max(0, (t - T.dollyStart) / T.monthStep));
}

/** Pull-back 0 → 1 (linear; the pose smooths it). Exactly 1 from the reveal cue. */
export function heatwaveReveal(t: number): number {
  const T = HEATWAVE_TIMING;
  return clamp01((t - T.pullBack) / (T.reveal - T.pullBack));
}

/** Peak-bar ignition 0 → 1, snapping on the reveal beat. */
export function heatwavePeak(t: number): number {
  return tween(t, HEATWAVE_TIMING.reveal, 0.3, easeOutExpo);
}

interface Cell {
  x: number;
  y: number;
  month: number;
  level: number;
}

export interface HeatwaveLayout extends SceneLayout {
  readonly boxes: {
    readonly kicker: Rect;
    readonly headline: Rect;
    readonly visual: Rect;
    readonly peakMonth: Rect;
    readonly caption: Rect;
    readonly calloutA: Rect;
    readonly calloutC: Rect;
  };
  /** Tier C calendar cells (logical px, identity camera). */
  readonly cells: readonly Cell[];
  readonly cell: number;
  /** Centre of each month block (Tier C). */
  readonly monthCenters: readonly { x: number; y: number }[];
  /** Skyline camera fit (zoom + view offset, logical px). */
  readonly cam: { zoom: number; dx: number; dy: number };
  /** Peak day index (-1 = none), its Tier A projected point and its Tier C cell centre. */
  readonly peak: number;
  readonly peakA: { x: number; y: number } | null;
  readonly peakC: { x: number; y: number } | null;
  readonly scrimTop: Rect;
  readonly scrimBottom: Rect;
}

function calendarCells(
  input: RenderInput,
  region: Rect,
  portrait: boolean,
): { cells: Cell[]; cell: number; monthCenters: { x: number; y: number }[] } {
  const { counts, levels } = input.stats.calendar;
  const year = input.stats.year;
  const first = jan1Dow(year);
  const n = counts.length;
  const monthOf: number[] = [];
  const domOf: number[] = [];
  const monthStartDow: number[] = [];
  {
    let m = 0;
    let dom = 0;
    for (let i = 0; i < n; i++) {
      const d = new Date(Date.UTC(year, 0, 1 + i));
      if (d.getUTCMonth() !== m) {
        m = d.getUTCMonth();
        dom = 0;
      }
      if (dom === 0) monthStartDow[m] = d.getUTCDay();
      monthOf.push(m);
      domOf.push(dom++);
    }
  }
  const cells: Cell[] = [];
  const monthCenters: { x: number; y: number }[] = [];
  if (portrait) {
    const g = 28;
    const cell = Math.min((region.w - 2 * g) / 21, (region.h - 3 * g) / 24);
    const bw = cell * 7;
    const bh = cell * 6;
    const gw = 3 * bw + 2 * g;
    const gh = 4 * bh + 3 * g;
    const ox = region.x + (region.w - gw) / 2;
    const oy = region.y + (region.h - gh) / 2;
    for (let m = 0; m < 12; m++) {
      monthCenters.push({
        x: ox + (m % 3) * (bw + g) + bw / 2,
        y: oy + Math.floor(m / 3) * (bh + g) + bh / 2,
      });
    }
    for (let i = 0; i < n; i++) {
      const m = monthOf[i]!;
      const week = Math.floor(((monthStartDow[m] ?? 0) + domOf[i]!) / 7);
      const wd = (first + i) % 7;
      cells.push({
        x: ox + (m % 3) * (bw + g) + wd * cell,
        y: oy + Math.floor(m / 3) * (bh + g) + week * cell,
        month: m,
        level: levels[i] ?? 0,
      });
    }
    return { cells, cell, monthCenters };
  }
  const cols = Math.floor((first + n - 1) / 7) + 1;
  const cell = Math.min(region.w / cols, region.h / 7);
  const ox = region.x + (region.w - cols * cell) / 2;
  const oy = region.y + (region.h - 7 * cell) / 2;
  const sums = Array.from({ length: 12 }, () => ({ x: 0, y: 0, n: 0 }));
  for (let i = 0; i < n; i++) {
    const c = {
      x: ox + Math.floor((first + i) / 7) * cell,
      y: oy + ((first + i) % 7) * cell,
      month: monthOf[i]!,
      level: levels[i] ?? 0,
    };
    cells.push(c);
    const s = sums[c.month]!;
    s.x += c.x + cell / 2;
    s.y += c.y + cell / 2;
    s.n++;
  }
  for (const s of sums) monthCenters.push(s.n ? { x: s.x / s.n, y: s.y / s.n } : { x: 0, y: 0 });
  return { cells, cell, monthCenters };
}

/** Zoom + offset that fit the full-grown skyline (wide pose) into `target`. */
function fitCamera(
  pose: ReturnType<typeof skylinePose>,
  geo: ReturnType<typeof skylineLayout>,
  spec: LayoutSpec,
  target: Rect,
  maxZoom: number,
): { zoom: number; dx: number; dy: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const x of [geo.min[0], geo.max[0]])
    for (const y of [0, geo.max[1]])
      for (const z of [geo.min[2], geo.max[2]]) {
        const q = projectPoint(pose, [x, y, z], spec.w, spec.h);
        if (!q) continue;
        x0 = Math.min(x0, q.x);
        x1 = Math.max(x1, q.x);
        y0 = Math.min(y0, q.y);
        y1 = Math.max(y1, q.y);
      }
  if (!(x1 > x0) || !(y1 > y0)) return { zoom: 1, dx: 0, dy: 0 };
  const zoom = Math.max(0.4, Math.min(maxZoom, target.w / (x1 - x0), target.h / (y1 - y0)));
  const cx = spec.w / 2;
  const cy = spec.h / 2;
  const dx = cx + ((x0 + x1) / 2 - cx) * zoom - (target.x + target.w / 2);
  const dy = cy + ((y0 + y1) / 2 - cy) * zoom - (target.y + target.h / 2);
  return { zoom, dx, dy };
}

function calloutBox(
  point: { x: number; y: number } | null,
  area: Rect,
  w: number,
  h: number,
): Rect {
  if (!point) return rect(area.x + (area.w - w) / 2, area.y, w, h);
  const above = point.y - 72 - h;
  const y = above >= area.y ? above : point.y + 72;
  return clampRect(rect(point.x - w / 2, y, w, h), area);
}

export function heatwaveLayout(spec: LayoutSpec, input: RenderInput): HeatwaveLayout {
  const s = safeRect(spec);
  const portrait = spec.orientation === 'portrait';
  const boxes = portrait
    ? {
        kicker: rect(s.x, 262, s.w, 44),
        headline: rect(s.x, 316, s.w, 150),
        visual: rect(s.x, 500, s.w, 820),
        peakMonth: rect(s.x, 1344, s.w, 76),
        caption: rect(s.x + 24, 1432, s.w - 48, 140),
      }
    : {
        kicker: rect(s.x, 80, 900, 40),
        headline: rect(s.x, 128, 1000, 112),
        visual: rect(s.x, 264, s.w, 520),
        peakMonth: rect(s.x, 830, 820, 72),
        caption: rect(s.x + 900, 830, s.w - 900, 150),
      };
  const { cells, cell, monthCenters } = calendarCells(input, boxes.visual, portrait);

  const geo = skylineLayout({
    counts: input.stats.calendar.counts,
    levels: input.stats.calendar.levels,
    year: input.stats.year,
    arrangement: portrait ? 'months' : 'strip',
  });
  const peak = geo.peakIndex;
  // Fit the wide shot into the visual box: a zoom + view offset on the skyline camera
  // (screen space: p' = c + (p − c)·zoom − offset), applied to the 2D projection too.
  const pose = skylinePose(geo, { month: 11, reveal: 1, aspect: spec.w / spec.h });
  const cam = fitCamera(pose, geo, spec, boxes.visual, portrait ? 1.0 : 1.7);
  const toScreen = (q: { x: number; y: number }) => ({
    x: spec.w / 2 + (q.x - spec.w / 2) * cam.zoom - cam.dx,
    y: spec.h / 2 + (q.y - spec.h / 2) * cam.zoom - cam.dy,
  });
  let peakA: { x: number; y: number } | null = null;
  let peakC: { x: number; y: number } | null = null;
  if (peak >= 0) {
    const d = geo.days[peak]!;
    const pr = projectPoint(pose, [d.x, d.height, d.z], spec.w, spec.h);
    if (pr) peakA = toScreen(pr);
    const c = cells[peak];
    if (c) peakC = { x: c.x + cell / 2, y: c.y + cell / 2 };
  }
  // Callouts stay between the headline and the peak-month label.
  const area = portrait
    ? rect(
        s.x,
        boxes.headline.y + boxes.headline.h + 16,
        s.w,
        boxes.peakMonth.y - 16 - (boxes.headline.y + boxes.headline.h + 16),
      )
    : rect(
        s.x,
        boxes.headline.y + boxes.headline.h + 12,
        s.w,
        boxes.peakMonth.y - 12 - (boxes.headline.y + boxes.headline.h + 12),
      );
  const [cw, ch] = portrait ? [600, 116] : [560, 108];
  return {
    boxes: {
      ...boxes,
      calloutA: calloutBox(peakA, area, cw, ch),
      calloutC: calloutBox(peakC, area, cw, ch),
    },
    cells,
    cell,
    monthCenters,
    cam,
    peak,
    peakA,
    peakC,
    scrimTop: rect(0, 0, spec.w, boxes.headline.y + boxes.headline.h + (portrait ? 120 : 60)),
    scrimBottom: portrait
      ? rect(0, boxes.peakMonth.y - 160, spec.w, spec.h - boxes.peakMonth.y + 160)
      : rect(0, boxes.peakMonth.y - 120, spec.w, spec.h - boxes.peakMonth.y + 120),
  };
}

// ── Tier C calendar ───────────────────────────────────────────────────

function monthLit(t: number, m: number): number {
  const T = HEATWAVE_TIMING;
  return tween(t, T.dollyStart - 0.1 + m * T.monthStep, 0.3, easeOutCubic);
}

function drawCalendar2d(ctx: Ctx2D, input: RenderInput, l: HeatwaveLayout, t: number): void {
  const p = input.palette;
  const v = l.boxes.visual;
  const portrait = input.layout.orientation === 'portrait';
  const rev = easeInOutCubic(heatwaveReveal(t));
  // 2D camera: close on the focused month, then pull back to the whole year.
  const m = heatwaveMonth(t);
  const a = Math.floor(m);
  const b = Math.min(11, a + 1);
  const ca = l.monthCenters[a]!;
  const cb = l.monthCenters[b]!;
  const focus = { x: lerp(ca.x, cb.x, m - a), y: lerp(ca.y, cb.y, m - a) };
  const vc = { x: v.x + v.w / 2, y: v.y + v.h / 2 };
  const zoom = lerp(portrait ? 1.9 : 2.6, 1, rev);
  const fx = lerp(focus.x, vc.x, rev);
  const fy = lerp(focus.y, vc.y, rev);
  ctx.save();
  ctx.translate(vc.x, vc.y);
  ctx.scale(zoom, zoom);
  ctx.translate(-fx, -fy);

  const size = l.cell * 0.82;
  const off = (l.cell - size) / 2;
  const rad = size * 0.22;
  // Batch cells by (month, level): one path + fill each.
  for (let month = 0; month < 12; month++) {
    const lit = monthLit(t, month);
    for (let level = 0; level <= 4; level++) {
      ctx.beginPath();
      let any = false;
      for (const c of l.cells) {
        if (c.month !== month || c.level !== level) continue;
        roundRect(ctx, c.x + off, c.y + off, size, size, rad);
        any = true;
      }
      if (!any) continue;
      const heat = p.heat[level]!;
      const flash = level > 0 ? Math.sin(Math.PI * lit) * 0.35 : 0;
      ctx.fillStyle =
        lit <= 0 ? withAlpha(p.ink700, 0.35) : mixHex(mixHex(p.ink900, heat, lit), p.paper, flash);
      ctx.fill();
    }
  }
  ctx.restore();

  // Peak cell ignites on the reveal beat.
  const k = heatwavePeak(t);
  if (k > 0 && l.peakC) {
    const { x, y } = l.peakC;
    glow(ctx, x, y, l.cell * 6, p.volt, 0.55 * k);
    glow(ctx, x, y, l.cell * 2.2, p.paper, 0.6 * k);
    fillRoundRect(
      ctx,
      rect(x - size / 2, y - size / 2, size, size),
      rad,
      mixHex(p.volt, p.paper, 0.5),
    );
  }
}

/**
 * While the camera is close the bars fill the frame and rise through the headline: a
 * near-solid band under the type (to just past the headline) that fades out as the
 * camera pulls back, so the wide shot is unchanged.
 */
function drawDollyScrim(ctx: Ctx2D, input: RenderInput, l: HeatwaveLayout, t: number): void {
  const close = 1 - easeInOutCubic(heatwaveReveal(t));
  if (close <= 0) return;
  const portrait = input.layout.orientation === 'portrait';
  const solid = l.boxes.headline.y + l.boxes.headline.h + 24;
  const end = solid + (portrait ? 220 : 160);
  const ink = input.palette.ink950;
  const g = ctx.createLinearGradient(0, 0, 0, end);
  g.addColorStop(0, withAlpha(ink, 0.9 * close));
  g.addColorStop(solid / end, withAlpha(ink, 0.8 * close));
  g.addColorStop(1, withAlpha(ink, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, input.layout.w, end);
}

// ── Callout ───────────────────────────────────────────────────────────

function drawCallout(
  ctx: Ctx2D,
  input: RenderInput,
  text: string,
  box: Rect,
  point: { x: number; y: number } | null,
  t: number,
): void {
  const p = input.palette;
  const k = tween(t, HEATWAVE_TIMING.calloutIn, 0.4, easeOutExpo);
  if (k <= 0) return;
  const y = box.y + rise(k, point && point.y < box.y ? -16 : 16);
  const b = { ...box, y };
  ctx.save();
  ctx.globalAlpha *= k;
  if (point) {
    const ax = Math.min(Math.max(point.x, b.x + 24), b.x + b.w - 24);
    const ay = point.y < b.y ? b.y : b.y + b.h;
    ctx.strokeStyle = withAlpha(p.volt, 0.9);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.fillStyle = p.volt;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  fillRoundRect(ctx, b, 20, withAlpha(p.ink950, 0.86));
  strokeRoundRect(ctx, b, 20, withAlpha(p.volt, 0.85), 3);
  ctx.restore();
  drawFitText(
    ctx,
    text,
    { x: b.x + 28, y: b.y + 14, w: b.w - 56, h: b.h - 28 },
    {
      role: 'sans',
      weight: '600',
      maxSize: 36,
      minSize: 22,
      maxLines: 2,
      color: p.paper,
      alpha: k,
      align: 'center',
      valign: 'middle',
      key: 'heatwave.peakDay',
      debug: input.debug,
    },
  );
}

// ── GPU ───────────────────────────────────────────────────────────────

interface HeatwaveGpu {
  scene: InstanceType<GpuHandle['three']['Scene']>;
  bg: FlowBackground;
  sky: HeatSkyline;
}

export const heatwave: SceneModule<HeatwaveLayout> = {
  id: 'heatwave',
  // The whole year in frame, peak lit, every label in place (9.6 s global).
  heroTime: 4.6,
  layout: (spec, input) => heatwaveLayout(spec, input),

  draw2dBackground(ctx, input, t, l) {
    paintFlow(ctx, input, {
      colors: [input.palette.ink900, input.palette.volt],
      t,
      intensity: 1,
      strength: 0.16,
      salt: 0x0b02,
    });
    drawCalendar2d(ctx, input, l, t);
  },

  draw2d(ctx, input, t, l) {
    const c = slotsOf(input, 'heatwave');
    if (!c) return;
    const p = input.palette;
    const b = l.boxes;
    const T = HEATWAVE_TIMING;
    const portrait = input.layout.orientation === 'portrait';
    const align = portrait ? 'center' : 'left';

    scrim(ctx, input, l.scrimTop, 'top', 0.82);
    scrim(ctx, input, l.scrimBottom, 'bottom', 0.86);
    drawDollyScrim(ctx, input, l, t);

    const kIn = tween(t, T.kickerIn, 0.5, easeOutExpo);
    if (kIn > 0) {
      drawFitText(ctx, c.kicker, b.kicker, {
        role: 'mono',
        weight: '500',
        maxSize: 30,
        minSize: 20,
        maxLines: 1,
        tracking: 0.04,
        color: p.volt,
        alpha: kIn,
        align,
        valign: 'middle',
        key: 'heatwave.kicker',
        debug: input.debug,
      });
    }
    const hIn = tween(t, T.headlineIn, 0.6, easeOutExpo);
    if (hIn > 0) {
      drawFitText(
        ctx,
        c.headline,
        { ...b.headline, y: b.headline.y + rise(hIn, 24) },
        {
          role: 'display',
          weight: '700',
          maxSize: portrait ? 88 : 80,
          minSize: 48,
          maxLines: 2,
          lineHeight: 1.06,
          color: p.paper,
          alpha: hIn,
          align,
          valign: 'top',
          key: 'heatwave.headline',
          debug: input.debug,
        },
      );
    }

    const tierC = input.tier === 'C';
    drawCallout(
      ctx,
      input,
      c.peakDay,
      tierC ? b.calloutC : b.calloutA,
      tierC ? l.peakC : l.peakA,
      t,
    );

    const mIn = tween(t, T.peakMonthIn, 0.55, easeOutExpo);
    if (mIn > 0) {
      drawFitText(
        ctx,
        c.peakMonth,
        { ...b.peakMonth, y: b.peakMonth.y + rise(mIn, 18) },
        {
          role: 'display',
          weight: '700',
          maxSize: 64,
          minSize: 36,
          maxLines: 1,
          color: p.volt,
          alpha: mIn,
          align,
          valign: 'middle',
          key: 'heatwave.peakMonth',
          debug: input.debug,
        },
      );
    }
    const capIn = tween(t, T.captionIn, 0.45, easeOutExpo);
    if (capIn > 0) {
      drawFitText(
        ctx,
        c.caption,
        { ...b.caption, y: b.caption.y + rise(capIn, 14) },
        {
          role: 'sans',
          weight: '500',
          maxSize: portrait ? 42 : 36,
          minSize: 26,
          maxLines: 3,
          color: p.paper,
          alpha: capIn,
          align,
          valign: 'top',
          key: 'heatwave.caption',
          debug: input.debug,
        },
      );
    }
  },

  lottie: {
    assets: () => [iconAsset('sparkle')],
    frameAt(f) {
      const point = f.input.tier === 'C' ? f.layout.peakC : f.layout.peakA;
      const meta = lottieMeta('icon-sparkle');
      if (!point || !meta || f.tLocal < HEATWAVE_TIMING.reveal) return [];
      const s = f.input.layout.orientation === 'portrait' ? 200 : 180;
      return [
        {
          asset: 'icon-sparkle',
          frame: lottieFrame(meta, f.tLocal, HEATWAVE_TIMING.reveal),
          rect: rect(point.x - s / 2, point.y - s / 2, s, s),
        },
      ];
    },
  },

  gpu: {
    setup(gpu, input, l) {
      const p = input.palette;
      const { w, h } = input.layout;
      const scene = new gpu.three.Scene();
      const bg = gpu.objects.flowBackground({
        colors: [p.ink950, mixHex(p.ink950, p.volt, 0.35)],
        veins: 0.25,
        salt: 2,
      });
      scene.add(bg.object);
      const sky = gpu.objects.heatSkyline({
        counts: input.stats.calendar.counts,
        levels: input.stats.calendar.levels,
        year: input.stats.year,
        heat: p.heat,
      });
      // Frame the year inside the visual box (persists across the per-frame poses).
      sky.camera.zoom = l.cam.zoom;
      sky.camera.setViewOffset(w, h, l.cam.dx, l.cam.dy, w, h);
      sky.camera.updateProjectionMatrix();
      return { scene, bg, sky } satisfies HeatwaveGpu;
    },
    update(gpu, state, f) {
      const s = state as HeatwaveGpu;
      const t = f.tLocal;
      const reveal = heatwaveReveal(t);
      s.bg.update({ t, intensity: 0.55 });
      s.sky.update({
        t,
        riseStart: 0,
        riseDuration: 0.6,
        stagger: 1.6,
        peak: heatwavePeak(t),
        glow: 1 + 0.15 * heatwavePeak(t),
        pose: {
          month: heatwaveMonth(t),
          reveal,
          orbit: (1 - easeInOutCubic(reveal)) * -0.22,
        },
      });
      gpu.render(s.scene);
      gpu.render(s.sky.object, s.sky.camera);
    },
    dispose(_gpu, state) {
      const s = state as HeatwaveGpu;
      s.bg.dispose();
      s.sky.dispose();
    },
  },
};
