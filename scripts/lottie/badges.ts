/**
 * The 10 archetype badges (scene 6). Each badge = a distinctive **plate silhouette**
 * (the outline) + an **emblem** inside it, assembled with the shared choreography:
 *
 * | frames | beat                                                                |
 * | ------ | ------------------------------------------------------------------- |
 * | 0–9    | seed flash (frame 0 is never blank)                                 |
 * | 0–16   | plate snaps in (35 % → 100 %, soft overshoot) and untwists 10°      |
 * | 2–20   | rim draws on (tone gradient); hairline follows at 8–26              |
 * | 10–32  | emblem parts pop / draw in, 2 frames apart                          |
 * | 24–38  | ray burst; twinkles pop at 28 and 32                                |
 * | 40–59  | hold: the final readable state                                      |
 *
 * 1024 × 1024 artboard, 30 fps, 60 frames (2.0 s).
 */
import type { ArchetypeId } from '../../src/core/types';
import {
  animation,
  EASE,
  ellipse,
  fill,
  gradientFill,
  gradientStroke,
  group,
  type LottieJson,
  path,
  rect,
  repeater,
  shape,
  type ShapeItem,
  shapeLayer,
  stroke,
  type Vec,
} from './dsl';
import { crescent, polyline, regularPoints, roundedPolygon } from './geometry';
import {
  drawFromCenter,
  drawOn,
  popScale,
  rayBurst,
  riseScale,
  seedFlash,
  STAGGER,
  tween,
  twinkle,
  twinklePrecomp,
} from './motion';
import { type AssetColors, toneColors } from './palette';

export const BADGE_SIZE = 1024;
export const BADGE_FRAMES = 60;
/** First frame of the final readable state. */
export const BADGE_SETTLE = 40;
const C: Vec = [BADGE_SIZE / 2, BADGE_SIZE / 2];

/** When the emblem starts (frame). */
const E0 = 10;

export interface BadgeDesign {
  id: ArchetypeId;
  /** Plate silhouette, for the style board. */
  silhouette: string;
  /** Emblem, for the style board. */
  emblem: string;
  /** Plate outline geometry, centered on (0, 0), fitting a ~400 px radius. */
  outline: () => ShapeItem;
  /** Optional dashes on the rim stroke. */
  rimDash?: { dash: number; gap: number };
  /** Emblem groups, back to front. `t` = emblem start frame. */
  draw: (c: AssetColors, t: number) => ShapeItem[];
  /** Twinkle positions (badge space), default top-right and bottom-left. */
  twinkles?: readonly [Vec, Vec];
}

const diag = (c: AssetColors, r = 260) =>
  gradientFill({
    stops: [
      { at: 0, color: c.a },
      { at: 1, color: c.b },
    ],
    start: [-r, -r],
    end: [r, r],
  });

const vert = (c: AssetColors, top: number, bottom: number, from = c.a, to = c.b) =>
  gradientFill({
    stops: [
      { at: 0, color: from },
      { at: 1, color: to },
    ],
    start: [0, top],
    end: [0, bottom],
  });

/** A group that pops in around `center`. */
function pop(
  name: string,
  at: number,
  center: Vec,
  children: ShapeItem[],
  extra: { r?: number } = {},
) {
  return group(name, children, {
    p: center,
    s: popScale(at),
    ...(extra.r ? { r: tween(at, 16, extra.r, 0, EASE.outBack) } : {}),
  });
}

/** Points along an arrow head at `tip`, pointing along `dir`. */
function arrowHead(tip: Vec, from: Vec, size: number, spread = 34): Vec[] {
  const ang = Math.atan2(tip[1]! - from[1]!, tip[0]! - from[0]!);
  const wing = (s: number): Vec => [
    tip[0]! - Math.cos(ang + (s * spread * Math.PI) / 180) * size,
    tip[1]! - Math.sin(ang + (s * spread * Math.PI) / 180) * size,
  ];
  return [wing(1), tip, wing(-1)];
}

// ── The ten designs ─────────────────────────────────────────────────

export const BADGES: readonly BadgeDesign[] = [
  {
    id: 'streak-machine',
    silhouette: 'Disc with a 7-segment rim (the days of a week)',
    emblem: 'Three interlocked chain links: “a chain of wins”',
    outline: () => ellipse([760, 760]),
    // Circumference π·760 ≈ 2387.6 → 7 segments of 341.1 px.
    rimDash: { dash: 297.1, gap: 44 },
    draw: (c, t) => {
      const link = (name: string, x: number, color: string, at: number) =>
        group(
          name,
          [
            shape(name, {
              paths: [rect([250, 132], { r: 66 })],
              paints: [stroke(color, { width: 38 })],
            }),
          ],
          { p: tween(at, 16, [x - 60, 0] as Vec, [x, 0] as Vec), s: popScale(at) },
        );
      return [
        group(
          'chain',
          [
            link('link-1', -168, c.a, t),
            link('link-2', 0, c.paper, t + STAGGER),
            link('link-3', 168, c.b, t + 2 * STAGGER),
          ],
          { r: -32 },
        ),
      ];
    },
  },
  {
    id: 'weekend-warrior',
    silhouette: 'Heater shield',
    emblem: 'Two tall bars (Saturday, Sunday) under a rank chevron',
    outline: () =>
      path(
        roundedPolygon(
          [
            [-330, -340],
            [330, -340],
            [330, -10],
            [240, 190],
            [0, 378],
            [-240, 190],
            [-330, -10],
          ],
          46,
        ),
      ),
    draw: (c, t) => {
      const bar = (name: string, x: number, from: string, to: string, at: number) =>
        group(
          name,
          [
            shape(name, {
              paths: [rect([118, 300], { p: [0, -150], r: 30 })],
              paints: [vert(c, -300, 0, from, to)],
            }),
          ],
          { p: [x, 190], s: riseScale(at) },
        );
      return [
        bar('sat', -80, c.a, c.b, t),
        bar('sun', 80, c.b, c.a, t + STAGGER),
        shape('chevron', {
          paths: [
            path(
              polyline([
                [-130, -170],
                [0, -248],
                [130, -170],
              ]),
            ),
          ],
          trim: drawFromCenter(t + 4 * STAGGER),
          paints: [stroke(c.paper, { width: 36 })],
        }),
      ];
    },
  },
  {
    id: 'reviewer',
    silhouette: 'Almond eye with five lashes',
    emblem: 'Iris (duotone), pupil and a highlight glint',
    outline: () =>
      path({
        v: [
          [-440, 0],
          [440, 0],
        ],
        o: [
          [236, -300],
          [-236, 300],
        ],
        i: [
          [236, 300],
          [-236, -300],
        ],
        closed: true,
      }),
    twinkles: [
      [330, -250],
      [-330, 230],
    ],
    draw: (c, t) => {
      const lashes = [-220, -110, 0, 110, 220].map((x, k) => {
        const y = -226 * Math.sqrt(1 - (x / 440) ** 2) - 18;
        const dx = x / 4.4;
        const len = 70;
        const n = Math.hypot(dx, y - 300);
        const to: Vec = [x + (dx / n) * len, y + ((y - 300) / n) * len];
        return shape(`lash-${k}`, {
          paths: [path(polyline([[x, y], to]))],
          trim: drawOn(t + 6 * STAGGER + k, 12),
          paints: [stroke(c.paper, { width: 24 })],
        });
      });
      return [
        pop(
          'iris',
          t,
          [0, 0],
          [shape('iris', { paths: [ellipse([340, 340])], paints: [diag(c, 170)] })],
        ),
        pop(
          'pupil',
          t + 2 * STAGGER,
          [0, 0],
          [shape('pupil', { paths: [ellipse([140, 140])], paints: [fill(c.ink)] })],
        ),
        pop(
          'glint',
          t + 4 * STAGGER,
          [56, -56],
          [shape('glint', { paths: [ellipse([52, 52])], paints: [fill(c.paper)] })],
        ),
        ...lashes,
      ];
    },
  },
  {
    id: 'polyglot',
    silhouette: 'Hexagon',
    emblem: 'Isometric cube: three faces, three languages',
    outline: () => path(roundedPolygon(regularPoints(6, 405), 52)),
    draw: (c, t) => {
      const [T, UR, LR, B, LL, UL] = regularPoints(6, 238) as [Vec, Vec, Vec, Vec, Vec, Vec];
      const O: Vec = [0, 0];
      const face = (name: string, pts: Vec[], paint: ShapeItem, at: number) => {
        const cx = pts.reduce((s, p) => s + p[0]!, 0) / pts.length;
        const cy = pts.reduce((s, p) => s + p[1]!, 0) / pts.length;
        const local = pts.map((p): Vec => [(p[0]! - cx) * 0.9, (p[1]! - cy) * 0.9]);
        return pop(
          name,
          at,
          [cx, cy],
          [shape(name, { paths: [path(roundedPolygon(local, 16))], paints: [paint] })],
        );
      };
      return [
        face('left', [UL, O, B, LL], fill(c.a), t + STAGGER),
        face('right', [O, UR, LR, B], fill(c.b), t + 2 * STAGGER),
        face('top', [T, UR, O, UL], fill(c.paper), t),
      ];
    },
  },
  {
    id: 'merge-machine',
    silhouette: 'Rounded square',
    emblem: 'A branch curving into main: the merge graph',
    outline: () =>
      path(
        roundedPolygon(
          [
            [-365, -365],
            [365, -365],
            [365, 365],
            [-365, 365],
          ],
          140,
        ),
      ),
    draw: (c, t) => {
      const node = (name: string, p: Vec, at: number) =>
        pop(name, at, p, [
          shape(`${name}-ring`, { paths: [ellipse([128, 128])], paints: [fill(c.paper)] }),
          shape(`${name}-hole`, { paths: [ellipse([52, 52])], paints: [fill(c.ink)] }),
        ]);
      return [
        shape('main', {
          paths: [
            path(
              polyline([
                [120, -215],
                [120, 215],
              ]),
            ),
          ],
          trim: drawOn(t, 18),
          paints: [stroke(c.a, { width: 48 })],
        }),
        shape('branch', {
          paths: [
            path({
              v: [
                [-140, -150],
                [120, 135],
              ],
              o: [
                [0, 200],
                [0, 0],
              ],
              i: [
                [0, 0],
                [-200, 0],
              ],
              closed: false,
            }),
          ],
          trim: drawOn(t + STAGGER, 18),
          paints: [stroke(c.b, { width: 48 })],
        }),
        node('node-main', [120, -215], t + 3 * STAGGER),
        node('node-branch', [-140, -150], t + 4 * STAGGER),
        node('node-merged', [120, 215], t + 6 * STAGGER),
      ];
    },
  },
  {
    id: 'sprinter',
    silhouette: 'Forward-leaning parallelogram',
    emblem: 'Lightning bolt with speed lines',
    outline: () =>
      path(
        roundedPolygon(
          [
            [-240, -350],
            [410, -350],
            [240, 350],
            [-410, 350],
          ],
          58,
        ),
      ),
    twinkles: [
      [360, -300],
      [-350, 300],
    ],
    draw: (c, t) => {
      const bolt: Vec[] = [
        [70, -300],
        [-140, 44],
        [-12, 44],
        [-82, 300],
        [168, -72],
        [34, -72],
        [146, -300],
      ];
      const lines = [
        [-120, 130],
        [0, 170],
        [120, 110],
      ].map(([y, w], k) =>
        shape(`speed-${k}`, {
          paths: [
            path(
              polyline([
                [-195, y!],
                [-195 - w!, y!],
              ]),
            ),
          ],
          trim: drawOn(t + (3 + k) * STAGGER, 12),
          paints: [stroke(k === 1 ? c.paper : c.b, { width: 26 })],
        }),
      );
      return [
        ...lines,
        pop(
          'bolt',
          t,
          [0, 0],
          [
            shape('bolt', {
              paths: [path(roundedPolygon(bolt, 10))],
              paints: [vert(c, -300, 300)],
            }),
          ],
          {
            r: -14,
          },
        ),
      ];
    },
  },
  {
    id: 'marathoner',
    silhouette: 'Stadium (a running track)',
    emblem: 'Two lanes, a heartbeat line and a checkered finish',
    outline: () =>
      path(
        roundedPolygon(
          [
            [-430, -270],
            [430, -270],
            [430, 270],
            [-430, 270],
          ],
          270,
        ),
      ),
    twinkles: [
      [380, -250],
      [-380, 240],
    ],
    draw: (c, t) => {
      const lane = (
        name: string,
        hw: number,
        hh: number,
        color: string,
        width: number,
        at: number,
        dash?: boolean,
      ) =>
        shape(name, {
          paths: [
            path(
              roundedPolygon(
                [
                  [-hw, -hh],
                  [hw, -hh],
                  [hw, hh],
                  [-hw, hh],
                ],
                hh,
              ),
            ),
          ],
          trim: drawOn(at, 20),
          paints: [stroke(color, { width, ...(dash ? { dash: { dash: 30, gap: 24 } } : {}) })],
        });
      // Checkered finish line across both lanes on the right: 2 columns × 6 rows.
      const squares = (name: string, x: number, y0: number, color: string) =>
        shape(name, {
          paths: [rect([26, 26], { p: [x, y0] })],
          paints: [fill(color)],
          repeater: repeater({ copies: 3, step: { p: [0, 52] } }),
        });
      return [
        lane('outer-lane', 340, 180, c.a, 24, t),
        lane('inner-lane', 256, 98, c.b, 14, t + STAGGER, true),
        shape('heartbeat', {
          paths: [
            path(
              polyline([
                [-176, 0],
                [-64, 0],
                [-30, -64],
                [14, 60],
                [48, 0],
                [176, 0],
              ]),
            ),
          ],
          trim: drawOn(t + 4 * STAGGER, 16, EASE.outQuart),
          paints: [stroke(c.paper, { width: 22 })],
        }),
        group(
          'finish',
          [
            squares('finish-a', -13, -65, c.paper),
            squares('finish-b', 13, -65, c.ink),
            squares('finish-c', -13, -39, c.ink),
            squares('finish-d', 13, -39, c.paper),
          ],
          { p: [298, 0], s: popScale(t + 7 * STAGGER) },
        ),
      ];
    },
  },
  {
    id: 'commit-cannon',
    silhouette: '12-point starburst',
    emblem: 'The commit glyph: a ring on a line, fired outward',
    outline: () =>
      path(
        roundedPolygon(
          Array.from({ length: 24 }, (_, k): Vec => {
            const r = k % 2 === 0 ? 418 : 330;
            const a = ((-90 + 15 * k) * Math.PI) / 180;
            return [Math.cos(a) * r, Math.sin(a) * r];
          }),
          16,
        ),
      ),
    draw: (c, t) => [
      shape('line', {
        paths: [
          path(
            polyline([
              [-300, 0],
              [300, 0],
            ]),
          ),
        ],
        trim: drawFromCenter(t + STAGGER, 14),
        paints: [
          gradientStroke(
            {
              stops: [
                { at: 0, color: c.a },
                { at: 1, color: c.b },
              ],
              start: [-300, 0],
              end: [300, 0],
            },
            { width: 56 },
          ),
        ],
      }),
      pop(
        'ring',
        t,
        [0, 0],
        [
          shape('ring', {
            paths: [ellipse([250, 250])],
            paints: [fill(c.ink), stroke(c.paper, { width: 54 })],
          }),
        ],
      ),
    ],
  },
  {
    id: 'steady-shipper',
    silhouette: 'Diamond (a road sign)',
    emblem: 'Four rising steps and an up-and-right arrow',
    outline: () =>
      path(
        roundedPolygon(
          [
            [0, -448],
            [448, 0],
            [0, 448],
            [-448, 0],
          ],
          70,
        ),
      ),
    twinkles: [
      [290, -290],
      [-290, 290],
    ],
    draw: (c, t) => {
      const heights = [100, 170, 240, 310];
      const bars = heights.map((h, k) => {
        const x = -147 + 98 * k;
        return group(
          `step-${k}`,
          [
            shape(`step-${k}`, {
              paths: [rect([74, h], { p: [0, -h / 2], r: 14 })],
              paints: [vert(c, -310, 0)],
            }),
          ],
          { p: [x, 190], s: riseScale(t + k * STAGGER) },
        );
      });
      const from: Vec = [-196, -24];
      const tip: Vec = [64, -222];
      return [
        ...bars,
        shape('arrow', {
          paths: [path(polyline([from, tip])), path(polyline(arrowHead(tip, from, 74)))],
          trim: drawOn(t + 5 * STAGGER, 14),
          paints: [stroke(c.paper, { width: 30 })],
        }),
      ];
    },
  },
  {
    id: 'quiet-builder',
    silhouette: 'House (pentagon)',
    emblem: 'A brick pyramid under a crescent moon',
    outline: () =>
      path(
        roundedPolygon(
          [
            [0, -405],
            [392, -92],
            [392, 362],
            [-392, 362],
            [-392, -92],
          ],
          44,
        ),
      ),
    twinkles: [
      [-40, -190],
      [330, -300],
    ],
    draw: (c, t) => {
      const row = (k: number, n: number, color: string) => {
        const w = 150;
        const step = w + 14;
        const y = 262 - k * 82;
        return group(
          `row-${k}`,
          [
            shape(`row-${k}`, {
              paths: [rect([w, 68], { p: [-((n - 1) * step) / 2, 0], r: 12 })],
              paints: [fill(color)],
              repeater: repeater({ copies: n, step: { p: [step, 0] } }),
            }),
          ],
          {
            p: [0, y],
            s: popScale(t + k * STAGGER, { from: 40 }),
            o: tween(t + k * STAGGER, 6, 0, 100),
          },
        );
      };
      return [
        row(0, 4, c.b),
        row(1, 3, c.a),
        row(2, 2, c.b),
        row(3, 1, c.paper),
        pop(
          'moon',
          t + 5 * STAGGER,
          [-180, -150],
          [shape('moon', { paths: [path(crescent(64, 56, 34, -26))], paints: [fill(c.paper)] })],
          { r: -30 },
        ),
      ];
    },
  },
];

/** Build one badge for a tone. */
export function buildBadge(design: BadgeDesign, tone: 'clean' | 'roast'): LottieJson {
  const c = toneColors(tone, design.id);
  const outline = design.outline;
  const rimGradient = {
    stops: [
      { at: 0, color: c.primary },
      { at: 1, color: c.secondary },
    ],
    start: [-400, -400] as Vec,
    end: [400, 400] as Vec,
  };
  const plate = shapeLayer(
    {
      name: 'plate',
      transform: {
        p: C,
        s: popScale(0, { from: 35, dur: 16, ease: EASE.outBackSoft }),
        r: tween(0, 18, -10, 0),
      },
    },
    [
      shape('plate', {
        paths: [outline()],
        paints: [
          gradientFill({
            stops: [
              { at: 0, color: c.plateTop },
              { at: 1, color: c.plateBottom },
            ],
            start: [0, -420],
            end: [0, 420],
          }),
        ],
      }),
      shape('hairline', {
        paths: [outline()],
        trim: drawOn(8, 18),
        paints: [stroke(c.paper, { width: 5, opacity: 24 })],
        transform: { s: [86, 86] },
      }),
      shape('rim', {
        paths: [outline()],
        trim: drawOn(2, 18),
        paints: [
          gradientStroke(rimGradient, {
            width: 26,
            ...(design.rimDash ? { dash: design.rimDash, cap: 'butt' } : {}),
          }),
        ],
      }),
    ],
  );
  const emblem = shapeLayer({ name: 'emblem', parent: 'plate' }, design.draw(c, E0));
  const [t1, t2] = design.twinkles ?? [
    [318, -318],
    [-338, 300],
  ];
  return animation({
    name: `GitReel badge: ${design.id} (${tone}) · CC0-1.0`,
    w: BADGE_SIZE,
    h: BADGE_SIZE,
    frames: BADGE_FRAMES,
    precomps: [twinklePrecomp(c.paper)],
    layers: [
      rayBurst('rays', {
        at: 24,
        center: C,
        color: c.secondary,
        inner: 440,
        outer: 492,
        count: 12,
        rotation: 15,
      }),
      plate,
      emblem,
      twinkle('twinkle-1', 28, [C[0]! + t1[0]!, C[1]! + t1[1]!], 56),
      twinkle('twinkle-2', 32, [C[0]! + t2[0]!, C[1]! + t2[1]!], 38),
      seedFlash(C, c.paper),
    ],
  });
}
