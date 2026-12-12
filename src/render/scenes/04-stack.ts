/**
 * Scene 4 · Stack (16.0–21.0 s, plan §5.4).
 *
 * - **L0 (GPU):** the top languages as glowing orbit rings in their official linguist
 *   colours (lifted to read on ink and kept distinct, `languageDisplayColors`), ring
 *   thickness ∝ share (relative to the top language, so one ring never vanishes), each
 *   sweeping in on its own beat; a near-neutral background so the language colours
 *   carry the scene.
 * - **Type:** the giant top-language name; a legend whose percentages count up on the
 *   same beats; the caption.
 * - **No languages:** the "Language-agnostic" variant (neutral rings, no legend).
 * - **Tier C:** the same rings as 2D ellipse strokes with additive glow and comets.
 *
 * 9:16: stacked rings, name below. 16:9: rings right, name left.
 */
import { formatPercent } from '@/core/copy';
import { BEAT } from '../timeline';
import { clamp01, easeOutCubic, easeOutExpo, tween } from '../easing';
import { safeRect } from '../layout';
import { languageDisplayColors, mixHex, withAlpha } from '../palette';
import { createPrng, mixSeed } from '../prng';
import { drawFitText } from '../primitives';
import type {
  Ctx2D,
  GpuHandle,
  LayoutSpec,
  Rect,
  RenderInput,
  SceneLayout,
  SceneModule,
} from '../types';
import type { FlowBackground, OrbitRings } from '../gpu/objects';
import { glow, paintFlow, rect, rise, slotsOf } from './_shared/a-kit';

/** Scene-local timing (seconds): ring/percentage `i` lands on beat `i`. */
export const STACK_TIMING = Object.freeze({
  kickerIn: 0.05,
  headlineIn: 0.15,
  nameIn: 0.25,
  firstBeat: 0,
  beat: BEAT,
  sweep: 0.45,
});

/** Sweep/count progress 0 → 1 of ring `i` (one per beat from the downbeat). */
export function stackRing(tLocal: number, i: number): number {
  const T = STACK_TIMING;
  return tween(tLocal, T.firstBeat + i * T.beat, T.sweep, easeOutExpo);
}

const GAP = 18;
const MIN_T = 10;
const MAX_T = 64;

interface RingSpec {
  color: string;
  /** Relative thickness share passed to the ring object (0–1). */
  share: number;
  radius: number;
  thickness: number;
}

export interface StackLayout extends SceneLayout {
  readonly boxes: Record<string, Rect>;
  readonly rings: readonly RingSpec[];
  readonly orbit: { x: number; y: number; radius: number; tilt: number; roll: number };
  readonly agnostic: boolean;
  /** Display colour of each top language (`languageDisplayColors`). */
  readonly colors: readonly string[];
  /** Legend rows (language index, or -1 = "Other"). */
  readonly legend: readonly { index: number; dot: Rect; name: Rect; pct: Rect }[];
}

function ringSpecs(
  input: RenderInput,
  radius: number,
  colors: readonly string[],
): { rings: RingSpec[]; agnostic: boolean } {
  const top = input.stats.languages.top;
  const p = input.palette;
  const agnostic = top.length === 0;
  const base = agnostic
    ? [
        { color: mixHex(p.ink950, p.paper, 0.42), share: 1 },
        { color: mixHex(p.ink950, p.primary, 0.7), share: 0.55 },
        { color: mixHex(p.ink950, p.secondary, 0.6), share: 0.3 },
      ]
    : (() => {
        const max = Math.max(...top.map((l) => l.share), 1e-6);
        return top.map((l, i) => ({ color: colors[i]!, share: clamp01(l.share / max) }));
      })();
  const rings: RingSpec[] = [];
  let r = radius;
  base.forEach((b, i) => {
    const th = MIN_T + (MAX_T - MIN_T) * b.share;
    if (i > 0) r -= rings[i - 1]!.thickness / 2 + GAP + th / 2;
    rings.push({ ...b, radius: Math.max(th / 2 + 1, r), thickness: th });
  });
  return { rings, agnostic };
}

export function stackLayout(spec: LayoutSpec, input: RenderInput): StackLayout {
  const s = safeRect(spec);
  const portrait = spec.orientation === 'portrait';
  const orbit = portrait
    ? { x: s.x + s.w / 2, y: 712, radius: 420, tilt: 0.5, roll: -0.18 }
    : { x: 1404, y: 540, radius: 420, tilt: 0.46, roll: -0.18 };
  const top = input.stats.languages.top;
  const colors = languageDisplayColors(top.map((l) => l.color));
  const { rings, agnostic } = ringSpecs(input, orbit.radius, colors);
  const rows = [
    ...top.map((_, i) => i),
    ...(input.stats.languages.otherShare >= 0.005 ? [-1] : []),
  ];
  const boxes: Record<string, Rect> = portrait
    ? {
        kicker: rect(s.x, 262, s.w, 44),
        headline: rect(s.x, 312, s.w, 60),
        visual: rect(s.x, 440, s.w, 544),
        topLanguage: rect(s.x, 990, s.w, agnostic ? 200 : 180),
        legend: rect(s.x + 24, 1188, s.w - 48, 204),
        caption: rect(s.x + 24, agnostic ? 1230 : 1412, s.w - 48, agnostic ? 200 : 164),
      }
    : {
        kicker: rect(s.x, 116, 820, 40),
        headline: rect(s.x, 164, 820, 56),
        visual: rect(1004, 96, 800, 888),
        topLanguage: rect(s.x, 236, 840, 230),
        // Narrower than the name column, so the percentages sit by their names rather
        // than out by the rings.
        legend: rect(s.x, 494, 600, 300),
        caption: rect(s.x, agnostic ? 520 : 820, 820, agnostic ? 220 : 180),
      };
  const legend: StackLayout['legend'][number][] = [];
  if (!agnostic) {
    const L = boxes.legend!;
    const cols = portrait ? 2 : 1;
    const nRows = Math.ceil(rows.length / cols);
    const rh = Math.min(64, L.h / Math.max(1, nRows));
    const cw = (L.w - (cols - 1) * 48) / cols;
    rows.forEach((index, k) => {
      const col = portrait ? k % 2 : 0;
      const row = portrait ? Math.floor(k / 2) : k;
      const x = L.x + col * (cw + 48);
      const y = L.y + row * rh;
      const dotS = 22;
      legend.push({
        index,
        dot: rect(x, y + (rh - dotS) / 2, dotS, dotS),
        name: rect(x + 40, y + 6, cw - 40 - 128, rh - 12),
        pct: rect(x + cw - 120, y + 6, 120, rh - 12),
      });
    });
  }
  return { boxes, rings, orbit, agnostic, colors, legend };
}

// ── Rings (Tier C) ────────────────────────────────────────────────────

function drawRings2d(ctx: Ctx2D, input: RenderInput, l: StackLayout, t: number): void {
  const { x, y, tilt, roll } = l.orbit;
  const prng = createPrng(mixSeed(input.seed, 0x0b17));
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  l.rings.forEach((r, i) => {
    const speed = (0.08 + prng.next() * 0.1) * (i % 2 ? -1 : 1);
    const phase = prng.next();
    const a = stackRing(t, i);
    if (a <= 0) return;
    const start = -Math.PI / 2;
    const end = start + Math.PI * 2 * a;
    const ell = (w: number, style: string, op: GlobalCompositeOperation) => {
      ctx.globalCompositeOperation = op;
      ctx.strokeStyle = style;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.ellipse(x, y, r.radius, r.radius * tilt, roll, start, end);
      ctx.stroke();
    };
    ell(r.thickness * 2.4, withAlpha(r.color, 0.07), 'lighter');
    ell(r.thickness * 1.4, withAlpha(r.color, 0.12), 'lighter');
    ell(r.thickness, withAlpha(r.color, 0.92), 'source-over');
    ell(
      Math.max(2, r.thickness * 0.18),
      withAlpha(mixHex(r.color, '#FFFFFF', 0.55), 0.6),
      'lighter',
    );
    ctx.globalCompositeOperation = 'lighter';
    // Comet highlight orbiting the ring (only on the swept part).
    const head = (((phase + t * speed) % 1) + 1) % 1;
    if (head <= a) {
      const ang = start + Math.PI * 2 * head;
      const ex = Math.cos(ang) * r.radius;
      const ey = Math.sin(ang) * r.radius * tilt;
      const cx = x + ex * Math.cos(roll) - ey * Math.sin(roll);
      const cy = y + ex * Math.sin(roll) + ey * Math.cos(roll);
      glow(ctx, cx, cy, r.thickness * 1.8 + 16, '#FFFFFF', 0.5);
    }
  });
  ctx.restore();
}

// ── GPU ───────────────────────────────────────────────────────────────

interface StackGpu {
  scene: InstanceType<GpuHandle['three']['Scene']>;
  bg: FlowBackground;
  rings: OrbitRings;
}

function tint(input: RenderInput): readonly [string, string] {
  const p = input.palette;
  const top = input.stats.languages.top[0]?.color ?? p.primary;
  return [p.ink900, mixHex(p.ink950, top, 0.22)];
}

export const stack: SceneModule<StackLayout> = {
  id: 'stack',
  // Every ring and percentage in (≤ 2.45 s): 19.0 s global.
  heroTime: 3.0,
  layout: (spec, input) => stackLayout(spec, input),

  draw2dBackground(ctx, input, t, l) {
    paintFlow(ctx, input, { colors: tint(input), t, strength: 0.5, salt: 0x0b04 });
    drawRings2d(ctx, input, l, t);
  },

  draw2d(ctx, input, t, l) {
    const c = slotsOf(input, 'stack');
    if (!c) return;
    const p = input.palette;
    const b = l.boxes;
    const T = STACK_TIMING;
    const portrait = input.layout.orientation === 'portrait';
    const align = portrait ? 'center' : 'left';
    const top = input.stats.languages.top;

    const kIn = tween(t, T.kickerIn, 0.5, easeOutExpo);
    if (kIn > 0) {
      drawFitText(ctx, c.kicker, b.kicker!, {
        role: 'mono',
        weight: '500',
        maxSize: 30,
        minSize: 20,
        maxLines: 1,
        tracking: 0.04,
        color: p.secondary,
        alpha: kIn,
        align,
        valign: 'middle',
        key: 'stack.kicker',
        debug: input.debug,
      });
    }
    const hIn = tween(t, T.headlineIn, 0.5, easeOutExpo);
    if (hIn > 0) {
      drawFitText(ctx, c.headline, b.headline!, {
        role: 'sans',
        weight: '600',
        maxSize: 46,
        minSize: 28,
        maxLines: 1,
        color: p.paper64,
        alpha: hIn,
        align,
        valign: 'middle',
        key: 'stack.headline',
        debug: input.debug,
      });
    }
    const nIn = tween(t, T.nameIn, 0.6, easeOutExpo);
    if (nIn > 0) {
      const box = b.topLanguage!;
      const fit = drawFitText(
        ctx,
        c.topLanguage,
        { ...box, y: box.y + rise(nIn, 36) },
        {
          role: 'display',
          weight: '800',
          maxSize: portrait ? 176 : 168,
          minSize: 64,
          maxLines: 2,
          lineHeight: 1.0,
          color: p.paper,
          alpha: nIn,
          align,
          valign: portrait ? 'middle' : 'top',
          key: 'stack.topLanguage',
          debug: input.debug,
        },
      );
      // Underline in the top language colour.
      const lineW = Math.min(fit.bounds.w, 360) * easeOutCubic(tween(t, T.nameIn + 0.2, 0.5));
      if (lineW > 1) {
        const lx = align === 'center' ? fit.bounds.x + (fit.bounds.w - lineW) / 2 : fit.bounds.x;
        ctx.fillStyle = l.colors[0] ?? p.primary;
        ctx.fillRect(lx, fit.bounds.y + fit.bounds.h + 6, lineW, 8);
      }
    }

    // Legend: each percentage counts up on its ring's beat.
    for (const row of l.legend) {
      const i = row.index < 0 ? top.length : row.index;
      const k = stackRing(t, i);
      if (k <= 0) continue;
      const lang = row.index >= 0 ? top[row.index]! : null;
      const share = lang ? lang.share : input.stats.languages.otherShare;
      const color = lang ? l.colors[row.index]! : mixHex(p.paper, p.ink950, 0.45);
      ctx.save();
      ctx.globalAlpha *= k;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(row.dot.x + row.dot.w / 2, row.dot.y + row.dot.h / 2, row.dot.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      drawFitText(ctx, lang ? lang.name : c.otherLabel, row.name, {
        role: 'sans',
        weight: '500',
        maxSize: 36,
        minSize: 22,
        maxLines: 1,
        color: p.paper,
        alpha: k,
        valign: 'middle',
        key: `stack.legend.${row.index}`,
        debug: input.debug,
      });
      const pct = k >= 1 ? formatPercent(share) : `${Math.round(share * 100 * k)}%`;
      drawFitText(ctx, pct, row.pct, {
        role: 'mono',
        weight: '500',
        maxSize: 34,
        minSize: 22,
        maxLines: 1,
        color: lang ? mixHex(p.paper, color, 0.35) : p.paper64,
        alpha: k,
        align: 'right',
        valign: 'middle',
        key: `stack.pct.${row.index}`,
        debug: input.debug,
      });
    }

    const capStart = l.agnostic
      ? 1.0
      : T.firstBeat + Math.min(4, Math.max(1, l.legend.length - 1)) * T.beat;
    const capIn = tween(t, capStart, 0.5, easeOutExpo);
    if (capIn > 0) {
      drawFitText(
        ctx,
        c.caption,
        { ...b.caption!, y: b.caption!.y + rise(capIn, 14) },
        {
          role: 'sans',
          weight: '500',
          maxSize: portrait ? 40 : 36,
          minSize: 26,
          maxLines: 3,
          color: p.paper,
          alpha: capIn,
          align,
          valign: 'top',
          key: 'stack.caption',
          debug: input.debug,
        },
      );
    }
  },

  gpu: {
    setup(gpu, input, l) {
      const scene = new gpu.three.Scene();
      const bg = gpu.objects.flowBackground({ colors: tint(input), veins: 0.35, salt: 4 });
      const rings = gpu.objects.orbitRings({
        rings: l.rings.map((r) => ({ color: r.color, share: r.share })),
        x: l.orbit.x,
        y: l.orbit.y,
        radius: l.orbit.radius,
        gap: GAP,
        minThickness: MIN_T,
        maxThickness: MAX_T,
        tilt: l.orbit.tilt,
        roll: l.orbit.roll,
      });
      scene.add(bg.object, rings.object);
      return { scene, bg, rings } satisfies StackGpu;
    },
    update(gpu, state, f) {
      const s = state as StackGpu;
      const t = f.tLocal;
      s.bg.update({ t, intensity: 0.85 });
      s.rings.update({
        t,
        appear: f.layout.rings.map((_, i) => stackRing(t, i)),
        glow: f.layout.agnostic ? 0.45 : 0.55,
      });
      gpu.render(s.scene);
    },
    dispose(_gpu, state) {
      const s = state as StackGpu;
      s.bg.dispose();
      s.rings.dispose();
    },
  },
};
