/**
 * Placeholder scenes (P08): a labeled frame per scene id so the story, export and dev
 * tools work before the real scenes land (P13/P14 swap them out in `./index.ts`).
 *
 * Each draws: a slowly drifting gradient in the scene's palette, the scene name, the
 * scene clock, its layout boxes, the safe zone, and the scene's real copy slots through
 * `fitText`. The Opener also rolls the contributions counter on its cues, so cue timing
 * is visible.
 */
import { cssFont } from '../assets';
import { easeOutExpo, tween } from '../easing';
import { inset, safeRect, split } from '../layout';
import { withAlpha } from '../palette';
import {
  digitCellWidth,
  drawCounter,
  drawFitText,
  drawTabular,
  fillRoundRect,
  linearGradient,
  radialGradient,
  strokeRoundRect,
} from '../primitives';
import { CUES, LOW_ACTIVITY_CUES, type SceneId } from '../timeline';
import type { Ctx2D, LayoutSpec, Rect, RenderInput, SceneLayout, SceneModule } from '../types';

export interface PlaceholderLayout extends SceneLayout {
  readonly boxes: {
    readonly safe: Rect;
    readonly label: Rect;
    readonly clock: Rect;
    readonly hero: Rect;
    readonly copy: Rect;
    readonly footer: Rect;
  };
}

const TITLES: Readonly<Record<SceneId, string>> = {
  opener: '01 · Opener',
  heatwave: '02 · Heatwave',
  streak: '03 · Streak',
  stack: '04 · Stack',
  impact: '05 · Impact',
  archetype: '06 · Archetype',
  finale: '07 · Finale',
  quiet: 'Low · Quiet year',
};

export function placeholderLayout(spec: LayoutSpec): PlaceholderLayout {
  const safe = safeRect(spec);
  const u = spec.u;
  if (spec.orientation === 'portrait') {
    const [label, clock, hero, copy, footer] = split(safe, 'rows', [2, 1, 5, 7, 1.2], 3 * u);
    return {
      boxes: { safe, label: label!, clock: clock!, hero: hero!, copy: copy!, footer: footer! },
    };
  }
  const [left, right] = split(safe, 'columns', [45, 55], 6 * u);
  const [label, clock, hero] = split(left!, 'rows', [2, 1, 4], 3 * u);
  const [copy, footer] = split(right!, 'rows', [8, 1], 3 * u);
  return {
    boxes: { safe, label: label!, clock: clock!, hero: hero!, copy: copy!, footer: footer! },
  };
}

function slotsOf(input: RenderInput, id: SceneId): [string, string][] {
  const c = input.copy.find((s) => s.sceneId === id);
  if (!c) return [['lorem', 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.']];
  return Object.entries(c.slots as Record<string, string>);
}

function drawBackground(ctx: Ctx2D, input: RenderInput, id: SceneId, tLocal: number): void {
  const { w, h } = input.layout;
  const [from, to] = input.palette.scenes[id];
  ctx.fillStyle = input.palette.ink950;
  ctx.fillRect(0, 0, w, h);
  const angle = 60 + tLocal * 12;
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = linearGradient(ctx, { x: 0, y: 0, w, h }, angle, [
    [0, from],
    [1, to],
  ]);
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
  const r = Math.max(w, h) * 0.75;
  ctx.fillStyle = radialGradient(ctx, w * 0.5, h * 0.55, r, [
    [0, withAlpha(input.palette.ink950, 0.2)],
    [1, withAlpha(input.palette.ink950, 0.92)],
  ]);
  ctx.fillRect(0, 0, w, h);
}

function drawSafeZone(ctx: Ctx2D, spec: LayoutSpec, safe: Rect): void {
  ctx.fillStyle = 'rgba(255,61,165,0.10)';
  ctx.fillRect(0, 0, spec.w, safe.y);
  ctx.fillRect(0, safe.y + safe.h, spec.w, spec.h - safe.y - safe.h);
  ctx.fillRect(0, safe.y, safe.x, safe.h);
  ctx.fillRect(safe.x + safe.w, safe.y, spec.w - safe.x - safe.w, safe.h);
  ctx.setLineDash([12, 10]);
  ctx.strokeStyle = 'rgba(255,61,165,0.6)';
  ctx.lineWidth = 2;
  ctx.strokeRect(safe.x, safe.y, safe.w, safe.h);
  ctx.setLineDash([]);
}

function createPlaceholderScene(id: SceneId): SceneModule<PlaceholderLayout> {
  return {
    id,
    heroTime: id === 'quiet' ? 4.5 : 2.25,
    layout: (spec) => placeholderLayout(spec),
    draw2dBackground(ctx, input, tLocal) {
      drawBackground(ctx, input, id, tLocal);
    },
    draw2d(ctx, input, tLocal, layout) {
      const { boxes } = layout;
      const p = input.palette;
      const u = input.layout.u;
      const enter = tween(tLocal, 0, 0.6, easeOutExpo);

      drawSafeZone(ctx, input.layout, boxes.safe);
      for (const [name, r] of Object.entries(boxes)) {
        if (name === 'safe') continue;
        strokeRoundRect(ctx, r, u, withAlpha(p.paper, 0.22), 2);
        ctx.font = cssFont('mono', 2.5 * u, '500');
        ctx.fillStyle = withAlpha(p.paper, 0.45);
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(name, r.x + r.w - u, r.y + r.h - u * 0.5);
      }

      drawFitText(ctx, TITLES[id], inset(boxes.label, 2 * u), {
        role: 'display',
        weight: '800',
        maxSize: 14 * u,
        minSize: 7 * u,
        maxLines: 2,
        color: p.paper,
        alpha: enter,
        key: `${id}.title`,
        debug: input.debug,
      });

      // Scene clock: tabular, so it never jitters.
      ctx.font = cssFont('mono', 5 * u, '500');
      ctx.fillStyle = p.volt;
      ctx.textBaseline = 'middle';
      const clock = `t ${tLocal.toFixed(2)}s · ${input.tier} · ${input.layout.ratio} · ${input.tone}`;
      drawTabular(ctx, clock, boxes.clock.x + 2 * u, boxes.clock.y + boxes.clock.h / 2, 'left');

      // Hero: the Opener rolls its counter on the cues; others show a big number.
      const hero = inset(boxes.hero, 2 * u);
      fillRoundRect(ctx, hero, 2 * u, withAlpha(p.ink900, 0.55));
      const cues = input.variant === 'low' ? LOW_ACTIVITY_CUES : CUES;
      const value =
        id === 'streak'
          ? input.stats.streaks.longest.length
          : id === 'heatwave'
            ? input.stats.totals.activeDays
            : input.stats.totals.contributions;
      const progress =
        id === 'opener'
          ? (tLocal - cues.counterStart) / (cues.counterLand - cues.counterStart)
          : tween(tLocal, 0.2, 1.2);
      const size = Math.min(hero.h * 0.72, 30 * u);
      ctx.font = cssFont('display', size, '800');
      ctx.fillStyle = p.paper;
      const digits = Math.max(1, String(Math.round(value)).length);
      const commas = Math.floor((digits - 1) / 3);
      const width = digits * digitCellWidth(ctx) + commas * ctx.measureText(',').width;
      if (width > hero.w - 4 * u)
        ctx.font = cssFont('display', (size * (hero.w - 4 * u)) / width, '800');
      drawCounter(ctx, {
        target: value,
        progress: Math.max(0, Math.min(1, progress)),
        x: hero.x + hero.w / 2,
        y: hero.y + hero.h / 2,
        lineHeight: size * 1.05,
        align: 'center',
      });

      // Copy slots, one fitText block each, in a stacked list.
      const slots = slotsOf(input, id).slice(0, 6);
      const rows = split(
        inset(boxes.copy, 2 * u),
        'rows',
        slots.map(() => 1),
        1.5 * u,
      );
      slots.forEach(([slot, text], i) => {
        const r = rows[i]!;
        const a = tween(tLocal, 0.3 + i * 0.08, 0.5, easeOutExpo);
        ctx.font = cssFont('mono', 2.25 * u, '500');
        ctx.fillStyle = withAlpha(p.secondary, 0.9 * a);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(slot, r.x, r.y);
        drawFitText(
          ctx,
          text,
          { x: r.x, y: r.y + 3 * u, w: r.w, h: Math.max(u, r.h - 3 * u) },
          {
            role: 'sans',
            weight: '500',
            maxSize: 5.5 * u,
            minSize: 3 * u,
            maxLines: 3,
            color: p.paper,
            alpha: a,
            key: `${id}.${slot}`,
            debug: input.debug,
          },
        );
      });

      drawFitText(
        ctx,
        `@${input.stats.profile.login} · placeholder scene (P08)`,
        inset(boxes.footer, u),
        {
          role: 'mono',
          weight: '500',
          maxSize: 3.5 * u,
          minSize: 2 * u,
          maxLines: 1,
          tracking: 0.04,
          color: p.paper64,
          valign: 'middle',
          key: `${id}.footer`,
          debug: input.debug,
        },
      );
    },
  };
}

/** One placeholder module per scene id. */
export const PLACEHOLDER_SCENES: Readonly<Record<SceneId, SceneModule>> = Object.freeze({
  opener: createPlaceholderScene('opener'),
  heatwave: createPlaceholderScene('heatwave'),
  streak: createPlaceholderScene('streak'),
  stack: createPlaceholderScene('stack'),
  impact: createPlaceholderScene('impact'),
  archetype: createPlaceholderScene('archetype'),
  finale: createPlaceholderScene('finale'),
  quiet: createPlaceholderScene('quiet'),
}) as Readonly<Record<SceneId, SceneModule>>;

export { createPlaceholderScene };
