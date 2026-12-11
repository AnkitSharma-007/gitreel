/**
 * Low-activity guide · "Quiet year?" (3.0–9.0 s of the 16 s story, plan §5.4).
 *
 * Warm and friendly, never a roast (the copy is always Clean on this path):
 * - **Type:** kicker → headline → body, then the three private-contributions steps
 *   from `ui.ts` land on consecutive beats (1.5, 2.0, 2.5 s local), each ticked off by a
 *   check; then the settings alternative and the "refresh" footer.
 * - **Graph card:** a mini contribution graph with a "private contributions" toggle.
 *   The toggle flips on the 3.0 s beat (6.0 s global) and the graph fills with a warm
 *   left-to-right wave: what turning the setting on does.
 * - **L0 (GPU):** a gentle flow field with a warm ember/volt glow. **Tier C:** the same as
 *   a 2D flow field + glow sprites.
 *
 * 9:16: a vertical stack. 16:9: headline, body and graph left; steps right.
 */
import { COLORS } from '@/config/tokens';
import { BEAT } from '../timeline';
import { clamp01, easeOutBack, easeOutCubic, easeOutExpo, tween } from '../easing';
import { safeRect } from '../layout';
import { mixHex, withAlpha } from '../palette';
import { createPrng, mixSeed } from '../prng';
import { drawFitText, fillRoundRect } from '../primitives';
import type {
  Ctx2D,
  GpuHandle,
  LayoutSpec,
  Rect,
  RenderInput,
  SceneLayout,
  SceneModule,
} from '../types';
import type { FlowBackground } from '../gpu/objects';
import { glow, paintFlow, rect, rise, slotsOf } from './_shared/a-kit';
import { drawCard, drawCheck } from './_shared/b-kit';

/** Scene-local timing (seconds). Step `i` lands on beat 3 + i. */
export const QUIET_TIMING = Object.freeze({
  kickerIn: 0.05,
  headlineIn: 0.2,
  visualIn: 0.5,
  bodyIn: 0.8,
  firstStep: 3 * BEAT,
  stepBeat: BEAT,
  toggle: 6 * BEAT,
  toggleDur: 0.3,
  wave: 0.9,
  altIn: 6 * BEAT,
  footerIn: 7 * BEAT,
});

/** Entrance 0 → 1 of step `i`. */
export function quietStep(tLocal: number, i: number): number {
  const T = QUIET_TIMING;
  return tween(tLocal, T.firstStep + i * T.stepBeat, 0.5, easeOutExpo);
}

/** Toggle position 0 (off) → 1 (on). */
export function quietToggle(tLocal: number): number {
  return tween(tLocal, QUIET_TIMING.toggle, QUIET_TIMING.toggleDur, easeOutBack);
}

interface Graph {
  panel: Rect;
  grid: Rect;
  pitch: number;
  cols: number;
  track: Rect;
}

export interface QuietLayout extends SceneLayout {
  readonly boxes: Record<string, Rect>;
  readonly steps: readonly { bullet: Rect; text: Rect }[];
  readonly graph: Graph;
  readonly align: 'center' | 'left';
}

function graphIn(panel: Rect): Graph {
  const pad = 32;
  const trackW = 128;
  const gridW = panel.w - 3 * pad - trackW;
  const gridH = panel.h - 2 * pad;
  const pitch = Math.min(gridH / 7, 28);
  const cols = Math.floor(gridW / pitch);
  const grid = rect(panel.x + pad, panel.y + (panel.h - 7 * pitch) / 2, cols * pitch, 7 * pitch);
  const track = rect(panel.x + panel.w - pad - trackW, panel.y + panel.h / 2 - 32, trackW, 64);
  return { panel, grid, pitch, cols, track };
}

export function quietLayout(spec: LayoutSpec): QuietLayout {
  const s = safeRect(spec);
  if (spec.orientation === 'portrait') {
    const ys = [990, 1100, 1210];
    return {
      boxes: {
        kicker: rect(s.x, 268, s.w, 56),
        headline: rect(s.x, 336, s.w, 190),
        visual: rect(s.x + 40, 548, s.w - 80, 220),
        body: rect(s.x + 24, 796, s.w - 48, 170),
        alt: rect(s.x + 24, 1326, s.w - 48, 140),
        footer: rect(s.x, 1490, s.w, 72),
      },
      steps: ys.map((y) => ({
        bullet: rect(s.x + 24, y + 16, 64, 64),
        text: rect(s.x + 112, y, s.w - 136, 96),
      })),
      graph: graphIn(rect(s.x + 40, 548, s.w - 80, 220)),
      align: 'center',
    };
  }
  const rx = 1000;
  const rw = s.x + s.w - rx;
  const ys = [120, 260, 400];
  return {
    boxes: {
      kicker: rect(s.x, 100, 860, 48),
      headline: rect(s.x, 160, 860, 200),
      body: rect(s.x, 380, 840, 200),
      visual: rect(s.x, 620, 840, 300),
      alt: rect(rx, 560, rw, 180),
      footer: rect(rx, 780, rw, 72),
    },
    steps: ys.map((y) => ({
      bullet: rect(rx, y + 28, 64, 64),
      text: rect(rx + 96, y, rw - 96, 120),
    })),
    graph: graphIn(rect(s.x, 620, 840, 300)),
    align: 'left',
  };
}

/** A warm accent for this path (ember mixed towards volt). */
const warm = (): string => mixHex(COLORS.ember, COLORS.volt, 0.25);

function drawGraph(ctx: Ctx2D, input: RenderInput, l: QuietLayout, t: number): void {
  const p = input.palette;
  const g = l.graph;
  const k = tween(t, QUIET_TIMING.visualIn, 0.6, easeOutExpo);
  if (k <= 0) return;
  const dy = rise(k, 24);
  ctx.save();
  ctx.globalAlpha *= k;
  ctx.translate(0, dy);
  drawCard(ctx, input, g.panel, {
    radius: 28,
    opacity: 0.78,
    rim: [withAlpha(warm(), 0.6), withAlpha(p.paper, 0.1)],
    rimWidth: 2,
    sheen: 1,
  });
  // Cells: a few public days before; the private ones fill in after the toggle.
  const on = quietToggle(t);
  const prng = createPrng(mixSeed(input.seed, 0x0b80));
  const cell = g.pitch * 0.78;
  const r = cell * 0.22;
  for (let c = 0; c < g.cols; c++) {
    const wave = tween(
      t,
      QUIET_TIMING.toggle + (c / g.cols) * QUIET_TIMING.wave,
      0.25,
      easeOutCubic,
    );
    for (let d = 0; d < 7; d++) {
      const roll = prng.next();
      const priv = 1 + Math.floor(prng.next() * 4);
      const x = g.grid.x + c * g.pitch;
      const y = g.grid.y + d * g.pitch;
      // ~5 % public days (always lit), ~45 % private days (lit by the wave).
      const color =
        roll < 0.05
          ? p.heat[1]
          : roll < 0.5
            ? mixHex(p.ink700, p.heat[priv as 1 | 2 | 3 | 4], wave)
            : p.ink700;
      fillRoundRect(ctx, rect(x, y, cell, cell), r, color);
    }
  }
  // Toggle switch.
  const tr = g.track;
  const trackColor = mixHex(p.ink700, warm(), clamp01(on));
  fillRoundRect(ctx, tr, tr.h / 2, trackColor);
  const knobR = tr.h / 2 - 7;
  const kx = tr.x + tr.h / 2 + (tr.w - tr.h) * clamp01(on) + (on > 1 ? (on - 1) * 10 : 0);
  ctx.fillStyle = p.paper;
  ctx.beginPath();
  ctx.arc(kx, tr.y + tr.h / 2, knobR, 0, Math.PI * 2);
  ctx.fill();
  if (on > 0)
    glow(
      ctx,
      kx,
      tr.y + tr.h / 2,
      90,
      warm(),
      0.3 * (1 - clamp01((t - QUIET_TIMING.toggle) / 1.2)),
    );
  ctx.restore();
}

// ── GPU ───────────────────────────────────────────────────────────────

interface QuietGpu {
  scene: InstanceType<GpuHandle['three']['Scene']>;
  bg: FlowBackground;
}

function flowColors(input: RenderInput): readonly [string, string] {
  return [input.palette.scenes.quiet[1], warm()];
}

export const quiet: SceneModule<QuietLayout> = {
  id: 'quiet',
  // Steps, toggle and the filled graph in (≤ 3.9 s): 8.0 s global, before the 8.6 s transition.
  heroTime: 5.0,
  layout: (spec) => quietLayout(spec),

  draw2dBackground(ctx, input, t) {
    paintFlow(ctx, input, { colors: flowColors(input), t, strength: 0.42, salt: 0x0b08 });
    const { w, h } = input.layout;
    glow(ctx, w * 0.5, h * 1.02, Math.max(w, h) * 0.6, warm(), 0.28);
  },

  draw2d(ctx, input, t, l) {
    const c = slotsOf(input, 'quiet');
    if (!c) return;
    const p = input.palette;
    const b = l.boxes;
    const T = QUIET_TIMING;
    const align = l.align;

    const kIn = tween(t, T.kickerIn, 0.5, easeOutExpo);
    if (kIn > 0) {
      drawFitText(ctx, c.kicker, b.kicker!, {
        role: 'mono',
        weight: '500',
        maxSize: 34,
        minSize: 22,
        maxLines: 1,
        tracking: 0.04,
        color: warm(),
        alpha: kIn,
        align,
        valign: 'middle',
        key: 'quiet.kicker',
        debug: input.debug,
      });
    }
    const hIn = tween(t, T.headlineIn, 0.6, easeOutExpo);
    if (hIn > 0) {
      drawFitText(
        ctx,
        c.headline,
        { ...b.headline!, y: b.headline!.y + rise(hIn, 24) },
        {
          role: 'display',
          weight: '700',
          maxSize: 84,
          minSize: 44,
          maxLines: 2,
          lineHeight: 1.04,
          color: p.paper,
          alpha: hIn,
          align,
          valign: 'top',
          key: 'quiet.headline',
          debug: input.debug,
        },
      );
    }
    drawGraph(ctx, input, l, t);
    const bIn = tween(t, T.bodyIn, 0.6, easeOutExpo);
    if (bIn > 0) {
      drawFitText(
        ctx,
        c.body,
        { ...b.body!, y: b.body!.y + rise(bIn, 16) },
        {
          role: 'sans',
          weight: '500',
          maxSize: 40,
          minSize: 28,
          maxLines: 4,
          color: p.paper,
          alpha: bIn,
          align,
          valign: 'top',
          key: 'quiet.body',
          debug: input.debug,
        },
      );
    }

    const steps = [c.step1, c.step2, c.step3];
    l.steps.forEach((st, i) => {
      const k = quietStep(t, i);
      if (k <= 0) return;
      const dx = rise(k, 28);
      const cx = st.bullet.x + st.bullet.w / 2 + dx;
      const cy = st.bullet.y + st.bullet.h / 2;
      ctx.save();
      ctx.globalAlpha *= k;
      ctx.fillStyle = withAlpha(warm(), 0.18);
      ctx.beginPath();
      ctx.arc(cx, cy, st.bullet.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = warm();
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.restore();
      drawCheck(
        ctx,
        cx,
        cy,
        st.bullet.w * 0.7,
        p.paper,
        tween(t, T.firstStep + i * T.stepBeat + 0.15, 0.3),
      );
      drawFitText(
        ctx,
        steps[i]!,
        { ...st.text, x: st.text.x + dx },
        {
          role: 'sans',
          weight: '600',
          maxSize: 38,
          minSize: 34,
          maxLines: 2,
          color: p.paper,
          alpha: k,
          valign: 'middle',
          key: `quiet.step${i + 1}`,
          debug: input.debug,
        },
      );
    });

    const aIn = tween(t, T.altIn, 0.6, easeOutExpo);
    if (aIn > 0) {
      drawFitText(ctx, c.alt, b.alt!, {
        role: 'sans',
        weight: '400',
        maxSize: 30,
        minSize: 22,
        maxLines: 4,
        color: p.paper64,
        alpha: aIn,
        align,
        valign: 'top',
        key: 'quiet.alt',
        debug: input.debug,
      });
    }
    const fIn = tween(t, T.footerIn, 0.6, easeOutExpo);
    if (fIn > 0) {
      drawFitText(ctx, c.footer, b.footer!, {
        role: 'mono',
        weight: '500',
        maxSize: 30,
        minSize: 22,
        maxLines: 2,
        color: warm(),
        alpha: fIn,
        align,
        valign: 'middle',
        key: 'quiet.footer',
        debug: input.debug,
      });
    }
  },

  gpu: {
    setup(gpu, input) {
      const scene = new gpu.three.Scene();
      const bg = gpu.objects.flowBackground({ colors: flowColors(input), salt: 8, veins: 0.35 });
      scene.add(bg.object);
      return { scene, bg } satisfies QuietGpu;
    },
    update(gpu, state, f) {
      const s = state as QuietGpu;
      s.bg.update({ t: f.tLocal, intensity: 0.6 });
      gpu.render(s.scene);
    },
    dispose(_gpu, state) {
      (state as QuietGpu).bg.dispose();
    },
  },
};
