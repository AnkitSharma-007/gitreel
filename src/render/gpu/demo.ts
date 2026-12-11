/**
 * Dev-only GPU layer demo (`/dev/scenes?scenes=dev-layers`): one module per timeline
 * window, each exercising a GPU object, plus the Lottie layer and every transition
 * between windows. Lets the layer be verified before the real scenes (P13/P14) exist.
 *
 * Three-free (types only): everything GPU comes through the `GpuHandle`, so importing
 * this file never pulls `three` into a chunk.
 */
import { cssFont } from '../assets';
import { easeOutExpo, tween } from '../easing';
import { inset, safeRect, split } from '../layout';
import { badgeAsset, iconAsset, lottieFrame, lottieMeta, stickerAsset } from '../lottie/assets';
import { linearGradient } from '../primitives';
import { drawCounter, drawFitText } from '../primitives';
import { withAlpha } from '../palette';
import { CUES, type SceneId } from '../timeline';
import type {
  Ctx2D,
  GpuHandle,
  LottieAssetRef,
  LottiePlacement,
  Rect,
  RenderInput,
  SceneFrame,
  SceneLayout,
  SceneModule,
  SceneRegistry,
} from '../types';
import type { Object3D, Scene } from 'three';
import type { FlowBackground, GpuObject } from './objects';
import type { HeatSkyline } from './objects/heat-skyline';
import { TRANSITION_INTO } from './transitions';
import './handle';

export const GPU_DEMO_ID = 'dev-layers' as const;

interface DemoLayout extends SceneLayout {
  readonly boxes: { safe: Rect; title: Rect; note: Rect; hero: Rect; visual: Rect };
}

interface DemoState {
  scene: Scene;
  bg: FlowBackground;
  sky?: HeatSkyline;
  items: (GpuObject<Object3D> & { update(u: { t: number } & Record<string, unknown>): void })[];
  dispose: (() => void)[];
}

const LABELS: Readonly<Record<SceneId, [string, string]>> = {
  opener: [
    'flow + emblem + burst',
    'gradient blooms from black · avatar rim light · burst on 2.5 s',
  ],
  heatwave: [
    'heat skyline',
    '365 instanced bars · dolly by month · reveal at 7.0 s · peak ignites',
  ],
  streak: ['trail + flame', 'particle trail · Lottie flame loop · luma wipe in'],
  stack: ['orbit rings', 'ring thickness = share · sweep on beats · luma wipe in'],
  impact: ['star shower', 'beat bursts · Lottie star · zoom-blur in'],
  archetype: ['badge + rim', 'Lottie badge assembly · chroma split + impact frame'],
  finale: ['confetti + seal', 'instanced confetti · Lottie sticker · luma wipe in'],
  quiet: ['quiet emblem', 'low-activity window · zoom-blur in'],
};

function demoLayout(spec: RenderInput['layout']): DemoLayout {
  const safe = safeRect(spec);
  const u = spec.u;
  if (spec.orientation === 'portrait') {
    const [title, note, hero, visual] = split(safe, 'rows', [1.4, 0.8, 1.6, 6], 2 * u);
    return { boxes: { safe, title: title!, note: note!, hero: hero!, visual: visual! } };
  }
  const [left, right] = split(safe, 'columns', [42, 58], 6 * u);
  const [title, note, hero] = split(left!, 'rows', [1.4, 0.9, 2.2], 2 * u);
  return { boxes: { safe, title: title!, note: note!, hero: hero!, visual: right! } };
}

const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

function square(r: Rect, k = 1): Rect {
  const s = Math.min(r.w, r.h) * k;
  const c = center(r);
  return { x: c.x - s / 2, y: c.y - s / 2, w: s, h: s };
}

function lottieFor(id: SceneId, input: RenderInput): LottieAssetRef | null {
  switch (id) {
    case 'streak':
      return iconAsset('flame');
    case 'impact':
      return iconAsset('star');
    case 'archetype':
      return badgeAsset(input.palette.archetypeId, input.tone);
    case 'finale':
      return stickerAsset('seal', input.tone);
    default:
      return null;
  }
}

function setupDemo(id: SceneId, gpu: GpuHandle, input: RenderInput, layout: DemoLayout): DemoState {
  const p = input.palette;
  const scene = new gpu.three.Scene();
  const bg = gpu.objects.flowBackground({
    colors: p.scenes[id],
    salt: id.length,
    veins: id === 'heatwave' ? 0.4 : 1,
  });
  scene.add(bg.object);
  const st: DemoState = { scene, bg, items: [], dispose: [() => bg.dispose()] };
  const v = layout.boxes.visual;
  const c = center(v);
  const add = (o: DemoState['items'][number]) => {
    scene.add(o.object);
    st.items.push(o);
    st.dispose.push(() => o.dispose());
  };
  switch (id) {
    case 'opener':
    case 'quiet': {
      const r = Math.min(v.w, v.h) * 0.22;
      add(
        gpu.objects.emblem({
          x: c.x,
          y: c.y - r * 0.4,
          radius: r,
          colors: [p.primary, p.secondary],
          avatar: input.assets.avatar,
        }) as DemoState['items'][number],
      );
      add(
        gpu.objects.particles({
          bursts: [
            {
              time: CUES.counterLand,
              x: c.x,
              y: c.y - r * 0.4,
              count: 160,
              colors: [p.paper, p.secondary, p.volt],
            },
          ],
        }) as DemoState['items'][number],
      );
      break;
    }
    case 'heatwave': {
      const sky = gpu.objects.heatSkyline({
        counts: input.stats.calendar.counts,
        levels: input.stats.calendar.levels,
        year: input.stats.year,
        heat: p.heat,
      });
      st.sky = sky;
      st.dispose.push(() => sky.dispose());
      break;
    }
    case 'streak': {
      const bursts = Array.from({ length: 8 }, (_, i) => ({
        time: 0.3 + i * 0.25,
        x: v.x + (v.w * (i + 0.5)) / 8,
        y: v.y + v.h * (0.75 - 0.05 * i),
        count: 28,
        speed: 260,
        life: 1.4,
        gravity: -120,
        size: 10,
        colors: [p.volt, p.secondary],
      }));
      add(gpu.objects.particles({ bursts }) as DemoState['items'][number]);
      break;
    }
    case 'stack': {
      const top = input.stats.languages.top.length
        ? input.stats.languages.top
        : [
            { color: '#3178C6', share: 0.46 },
            { color: '#F1E05A', share: 0.27 },
            { color: '#DEA584', share: 0.15 },
            { color: '#3572A5', share: 0.12 },
          ];
      add(
        gpu.objects.orbitRings({
          rings: top.map((l) => ({ color: l.color, share: l.share })),
          x: c.x,
          y: c.y,
          radius: Math.min(v.w, v.h / 0.42) * 0.46,
        }) as unknown as DemoState['items'][number],
      );
      break;
    }
    case 'impact': {
      const bursts = [0, 1, 2, 3].map((i) => ({
        time: 0.5 + i * 0.5,
        x: v.x + v.w * (0.2 + 0.2 * i),
        y: v.y + v.h * 0.15,
        count: 70,
        speed: 520,
        angle: Math.PI / 2,
        spread: 1.6,
        gravity: 900,
        life: 1.6,
        colors: [p.volt, p.paper, p.primary],
      }));
      add(gpu.objects.particles({ bursts }) as DemoState['items'][number]);
      break;
    }
    case 'archetype': {
      const r = Math.min(v.w, v.h) * 0.3;
      add(
        gpu.objects.emblem({
          x: c.x,
          y: c.y,
          radius: r,
          colors: p.archetype,
          fill: p.ink950,
          rim: 4,
          halo: r * 1.2,
        }) as DemoState['items'][number],
      );
      break;
    }
    case 'finale': {
      add(
        gpu.objects.confetti({
          area: { x: 0, y: 0, w: input.layout.w, h: input.layout.h },
          start: 0.2,
          colors: [p.primary, p.secondary, p.volt, p.paper],
        }) as DemoState['items'][number],
      );
      break;
    }
  }
  return st;
}

function updateDemo(id: SceneId, gpu: GpuHandle, st: DemoState, f: SceneFrame<DemoLayout>): void {
  const t = f.tLocal;
  // Update every object first, then draw: the scene holds the background + items.
  st.bg.update({ t, intensity: id === 'opener' ? tween(t, 0, 1.2, easeOutExpo) : 1 });
  const appear = [0, 1, 2, 3].map((i) => tween(t, 0.25 + i * 0.5, 0.45, easeOutExpo));
  for (const it of st.items)
    it.update({ t, intensity: tween(t, 0.1, 0.6), appear, scale: 0.9 + 0.1 * tween(t, 0, 0.5) });
  gpu.render(st.scene);
  if (st.sky) {
    // One month per half-beat from 0.5 s, reveal at the 7.0 s cue (tLocal 4.0).
    st.sky.update({
      t,
      riseStart: 0.1,
      stagger: 1.6,
      peak: tween(t, 4.6, 0.6),
      pose: { month: Math.min(11, Math.max(0, (t - 0.5) * 4)), reveal: tween(t, 4.0, 1.0) },
    });
    gpu.render(st.sky.object, st.sky.camera);
  }
}

function drawBackground(ctx: Ctx2D, input: RenderInput, id: SceneId): void {
  const { w, h } = input.layout;
  const [a, b] = input.palette.scenes[id];
  ctx.fillStyle = input.palette.ink950;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = linearGradient(ctx, { x: 0, y: 0, w, h }, 70, [
    [0, a],
    [1, b],
  ]);
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
}

export function createGpuDemoScene(id: SceneId): SceneModule<DemoLayout> {
  return {
    id: GPU_DEMO_ID,
    heroTime: id === 'heatwave' ? 5.5 : 2.4,
    layout: (spec) => demoLayout(spec),
    draw2dBackground(ctx, input) {
      drawBackground(ctx, input, id);
    },
    draw2d(ctx, input, tLocal, layout) {
      const { boxes } = layout;
      const p = input.palette;
      const u = input.layout.u;
      const [title, note] = LABELS[id];
      const enter = tween(tLocal, 0, 0.5, easeOutExpo);
      drawFitText(ctx, title, boxes.title, {
        role: 'display',
        weight: '800',
        maxSize: 13 * u,
        minSize: 6 * u,
        color: p.paper,
        alpha: enter,
        key: `${id}.title`,
        debug: input.debug,
      });
      drawFitText(
        ctx,
        `${note} · tier ${input.tier} · in: ${TRANSITION_INTO[id].kind}`,
        boxes.note,
        {
          role: 'mono',
          weight: '500',
          maxSize: 3.5 * u,
          minSize: 2.5 * u,
          maxLines: 2,
          color: withAlpha(p.paper, 0.72),
          alpha: enter,
          key: `${id}.note`,
          debug: input.debug,
        },
      );
      const hero = inset(boxes.hero, u);
      ctx.font = cssFont('display', Math.min(hero.h * 0.8, 26 * u), '800');
      ctx.fillStyle = p.paper;
      drawCounter(ctx, {
        target: input.stats.totals.contributions,
        progress: Math.max(0, Math.min(1, (tLocal - 0.3) / 1.4)),
        x: hero.x + hero.w / 2,
        y: hero.y + hero.h / 2,
        lineHeight: Math.min(hero.h * 0.8, 26 * u) * 1.05,
        align: 'center',
      });
    },
    gpu: {
      setup: (gpu, input, layout) => setupDemo(id, gpu, input, layout),
      update: (gpu, st, f) => updateDemo(id, gpu, st as DemoState, f),
      dispose: (_gpu, st) => {
        for (const d of (st as DemoState).dispose) d();
      },
    },
    lottie: {
      assets: (input) => {
        const ref = lottieFor(id, input);
        return ref ? [ref] : [];
      },
      frameAt: (f): LottiePlacement[] => {
        const ref = lottieFor(id, f.input);
        if (!ref) return [];
        const meta = lottieMeta(ref.id);
        if (!meta) return [];
        const v = f.layout.boxes.visual;
        const rect =
          id === 'archetype' ? square(v, 0.62) : id === 'finale' ? square(v, 0.5) : square(v, 0.36);
        return [{ asset: ref.id, frame: lottieFrame(meta, f.tLocal, 0.1), rect }];
      },
    },
  } as SceneModule<DemoLayout>;
}

/** The demo registry: every timeline id renders its demo module. */
export function createGpuDemoRegistry(): SceneRegistry {
  const ids: SceneId[] = [
    'opener',
    'heatwave',
    'streak',
    'stack',
    'impact',
    'archetype',
    'finale',
    'quiet',
  ];
  return Object.freeze(
    Object.fromEntries(ids.map((id) => [id, createGpuDemoScene(id)])) as unknown as Record<
      SceneId,
      SceneModule
    >,
  );
}
