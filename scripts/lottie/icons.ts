/**
 * Icons (512 × 512, tone-neutral) and finale stickers (1024 × 1024, Clean/Roast).
 * Same motion language as the badges: seed on frame 0, pop with overshoot,
 * draw-on strokes, a spark, then hold (or loop, for the flames).
 */
import {
  animation,
  EASE,
  ellipse,
  fill,
  gradientFill,
  group,
  type LottieJson,
  path,
  rect,
  shape,
  type ShapeItem,
  shapeLayer,
  star,
  stroke,
  type Vec,
} from './dsl';
import { flamePath, polyline, roundedPolygon } from './geometry';
import {
  drawOn,
  popScale,
  rayBurst,
  seedFlash,
  STAGGER,
  track,
  tween,
  twinkle,
  twinklePrecomp,
} from './motion';
import { type AssetColors, toneColors } from './palette';

export const ICON_SIZE = 512;
export const STICKER_SIZE = 1024;

export interface AssetTiming {
  frames: number;
  /** First frame of the final readable state. */
  settle: number;
  /** Seamless loop range `[start, end)` (frame `end` ≡ frame `start`), if any. */
  loop?: readonly [number, number];
}

const NEUTRAL = toneColors('clean');

/** Flame body: outer gradient body + inner core, flickering in a loop. */
function flame(
  c: AssetColors,
  h: number,
  at: number,
  loop: readonly [number, number],
  core: string,
): ShapeItem[] {
  const [l0, l1] = loop;
  const third = (l1 - l0) / 3;
  const flicker = (amp: number) =>
    track<Vec>(
      [l0, [100, 100], EASE.inOut],
      [l0 + third, [100 - amp, 100 + amp * 1.6], EASE.inOut],
      [l0 + 2 * third, [100 + amp * 0.8, 100 - amp], EASE.inOut],
      [l1, [100, 100]],
    );
  const body = flamePath(h);
  return [
    group(
      'flame',
      [
        shape('flame-body', {
          paths: [path(body)],
          paints: [
            gradientFill({
              stops: [
                { at: 0, color: c.volt },
                { at: 0.45, color: c.ember },
                { at: 1, color: c.magenta },
              ],
              start: [0, (-h / 2) * 1.02],
              end: [0, (h / 2) * 0.9],
            }),
          ],
          transform: { p: [0, h * 0.44], a: [0, h * 0.44], s: flicker(3.5) },
        }),
        shape('flame-core', {
          paths: [path(flamePath(h * 0.5))],
          paints: [
            gradientFill({
              stops: [
                { at: 0, color: c.paper },
                { at: 1, color: core },
              ],
              start: [0, -h * 0.25],
              end: [0, h * 0.22],
            }),
          ],
          transform: { p: [0, h * 0.2], a: [0, h * 0.22], s: flicker(6) },
        }),
      ],
      {
        p: [0, 0],
        s: popScale(at, { from: 25, dur: 14 }),
        // Settles exactly at the loop start, so frames l0 and l1 match (seamless loop).
        r: track<number>(
          [at, -8, EASE.outBack],
          [l0, 0, EASE.inOut],
          [l0 + third, 2, EASE.inOut],
          [l0 + 2 * third, -2, EASE.inOut],
          [l1, 0],
        ),
      },
    ),
  ];
}

// ── Icons ───────────────────────────────────────────────────────────

export interface IconDesign extends AssetTiming {
  name: string;
  use: string;
  build: () => LottieJson;
}

const IC: Vec = [ICON_SIZE / 2, ICON_SIZE / 2];

function icon(
  name: string,
  frames: number,
  layers: Parameters<typeof animation>[0]['layers'],
  precomps = false,
): LottieJson {
  return animation({
    name: `GitReel icon: ${name} · CC0-1.0`,
    w: ICON_SIZE,
    h: ICON_SIZE,
    frames,
    layers,
    ...(precomps ? { precomps: [twinklePrecomp(NEUTRAL.paper)] } : {}),
  });
}

export const ICONS: readonly IconDesign[] = [
  {
    name: 'flame',
    use: 'Streak scene: the streak counter’s flame (loop frames 16–46)',
    frames: 46,
    settle: 16,
    loop: [16, 46],
    build: () =>
      icon('flame', 46, [
        shapeLayer(
          { name: 'flame', transform: { p: [IC[0]!, IC[1]! + 8] } },
          flame(NEUTRAL, 400, 0, [16, 46], NEUTRAL.volt),
        ),
      ]),
  },
  {
    name: 'star',
    use: 'Impact scene: repo stars (star shower, repo card)',
    frames: 30,
    settle: 18,
    build: () =>
      icon('star', 30, [
        shapeLayer({ name: 'pulse', ip: 4, op: 22, transform: { p: IC } }, [
          shape('pulse', {
            paths: [ellipse([380, 380])],
            paints: [stroke(NEUTRAL.volt, { width: 10, opacity: tween(4, 16, 90, 0) })],
            transform: { s: tween(4, 16, [80, 80] as Vec, [128, 128] as Vec, EASE.outQuart) },
          }),
        ]),
        shapeLayer(
          {
            name: 'star',
            transform: {
              p: IC,
              s: popScale(0, { from: 30, dur: 14 }),
              r: tween(0, 18, -72, 0, EASE.outBack),
            },
          },
          [
            shape('star', {
              paths: [
                star({
                  points: 5,
                  outer: 196,
                  inner: 84,
                  outerRound: 6,
                  innerRound: 4,
                  p: [0, 10],
                }),
              ],
              paints: [
                gradientFill({
                  stops: [
                    { at: 0, color: NEUTRAL.volt },
                    { at: 1, color: NEUTRAL.ember },
                  ],
                  start: [0, -180],
                  end: [0, 200],
                }),
              ],
            }),
            shape('star-shine', {
              paths: [star({ points: 5, outer: 70, inner: 30, p: [0, 10] })],
              paints: [fill(NEUTRAL.paper, 70)],
              transform: { s: popScale(6) },
            }),
          ],
        ),
      ]),
  },
  {
    name: 'sparkle',
    use: 'Highlight burst on counters / peak day; ends on a resting sparkle',
    frames: 30,
    settle: 22,
    build: () =>
      icon(
        'sparkle',
        30,
        [
          rayBurst('rays', {
            at: 2,
            center: IC,
            color: NEUTRAL.volt,
            inner: 150,
            outer: 236,
            count: 8,
            width: 14,
          }),
          shapeLayer(
            {
              name: 'sparkle',
              transform: {
                p: IC,
                s: track<Vec>(
                  [0, [35, 35], EASE.outBack],
                  [10, [118, 118], EASE.outQuart],
                  [22, [86, 86]],
                ),
                r: tween(0, 22, -45, 0, EASE.outQuart),
              },
            },
            [
              shape('sparkle', {
                paths: [star({ points: 4, outer: 180, inner: 36 })],
                paints: [
                  gradientFill({
                    stops: [
                      { at: 0, color: NEUTRAL.paper },
                      { at: 1, color: NEUTRAL.volt },
                    ],
                    start: [0, 0],
                    end: [0, 180],
                    type: 'radial',
                  }),
                ],
              }),
            ],
          ),
          twinkle('mini-1', 8, [IC[0]! + 150, IC[1]! - 140], 40),
          twinkle('mini-2', 11, [IC[0]! - 160, IC[1]! + 120], 30),
          twinkle('mini-3', 14, [IC[0]! + 130, IC[1]! + 160], 24),
          seedFlash(IC, NEUTRAL.paper, 30, 8),
        ],
        true,
      ),
  },
  {
    name: 'check',
    use: 'Generic “done” mark (export done, shipped)',
    frames: 24,
    settle: 20,
    build: () =>
      icon('check', 24, [
        shapeLayer({ name: 'disc', transform: { p: IC, s: popScale(0, { from: 30, dur: 12 }) } }, [
          shape('disc', {
            paths: [ellipse([400, 400])],
            paints: [
              gradientFill({
                stops: [
                  { at: 0, color: NEUTRAL.cyan },
                  { at: 1, color: NEUTRAL.volt },
                ],
                start: [-200, -200],
                end: [200, 200],
              }),
            ],
          }),
          shape('tick', {
            paths: [
              path(
                polyline([
                  [-96, 6],
                  [-26, 76],
                  [112, -70],
                ]),
              ),
            ],
            trim: drawOn(7, 12, EASE.outQuart),
            paints: [stroke(NEUTRAL.ink, { width: 44 })],
          }),
        ]),
      ]),
  },
];

// ── Finale stickers ─────────────────────────────────────────────────

export interface StickerDesign extends AssetTiming {
  name: string;
  use: string;
  build: (tone: 'clean' | 'roast') => LottieJson;
}

const SC: Vec = [STICKER_SIZE / 2, STICKER_SIZE / 2];

function sticker(
  name: string,
  tone: string,
  frames: number,
  layers: Parameters<typeof animation>[0]['layers'],
  c: AssetColors,
): LottieJson {
  return animation({
    name: `GitReel sticker: ${name} (${tone}) · CC0-1.0`,
    w: STICKER_SIZE,
    h: STICKER_SIZE,
    frames,
    layers,
    precomps: [twinklePrecomp(c.paper)],
  });
}

const toneGradient = (c: AssetColors, r: number) =>
  gradientFill({
    stops: [
      { at: 0, color: c.primary },
      { at: 1, color: c.secondary },
    ],
    start: [-r, -r],
    end: [r, r],
  });

export const STICKERS: readonly StickerDesign[] = [
  {
    name: 'seal',
    use: 'Finale: year-stamp seal. The type layer prints the year in the dark center (r ≈ 290 px)',
    frames: 45,
    settle: 30,
    build: (tone) => {
      const c = toneColors(tone);
      return sticker(
        'seal',
        tone,
        45,
        [
          rayBurst('rays', { at: 8, center: SC, color: c.volt, inner: 450, outer: 500, count: 16 }),
          shapeLayer(
            {
              name: 'seal',
              transform: {
                p: SC,
                // Stamp: drops from 122 % onto the page, squashes, settles tilted.
                s: track<Vec>(
                  [0, [122, 122], EASE.in],
                  [8, [95, 95], EASE.outBack],
                  [20, [100, 100]],
                ),
                r: tween(0, 20, -28, -8, EASE.outQuart),
              },
            },
            [
              shape('edge', {
                paths: [
                  star({ points: 30, outer: 430, inner: 398, outerRound: 40, innerRound: 40 }),
                ],
                paints: [toneGradient(c, 430)],
              }),
              shape('ring', {
                paths: [ellipse([680, 680])],
                paints: [
                  stroke(c.paper, {
                    width: 10,
                    opacity: 80,
                    dash: { dash: 20, gap: 16, offset: tween(8, 30, 0, 120) },
                    cap: 'butt',
                  }),
                ],
              }),
              shape('center', { paths: [ellipse([590, 590])], paints: [fill(c.ink)] }),
              group('pips', [
                pip('pip-left', [-365, 0], c.paper, 14),
                pip('pip-right', [365, 0], c.paper, 14 + STAGGER),
              ]),
            ],
          ),
          twinkle('twinkle-1', 18, [SC[0]! + 330, SC[1]! - 360], 50),
          seedFlash(SC, c.paper, 60),
        ],
        c,
      );
    },
  },
  {
    name: 'flame-burst',
    use: 'Finale: “on fire” sticker (loop frames 20–50)',
    frames: 50,
    settle: 20,
    loop: [20, 50],
    build: (tone) => {
      const c = toneColors(tone);
      return sticker(
        'flame-burst',
        tone,
        50,
        [
          shapeLayer(
            {
              name: 'burst',
              transform: {
                p: SC,
                s: popScale(0, { from: 20, dur: 14 }),
                r: tween(0, 20, -30, 0, EASE.outBack),
              },
            },
            [
              shape('burst', {
                paths: [path(roundedPolygon(burstPoints(14, 420, 300), 18))],
                paints: [toneGradient(c, 420), stroke(c.paper, { width: 14, opacity: 90 })],
              }),
              shape('burst-inner', {
                paths: [ellipse([470, 470])],
                paints: [fill(c.ink)],
                transform: { s: popScale(4) },
              }),
            ],
          ),
          shapeLayer(
            { name: 'flame', transform: { p: [SC[0]!, SC[1]! + 10] } },
            flame(c, 380, 6, [20, 50], c.volt),
          ),
          twinkle('twinkle-1', 16, [SC[0]! + 300, SC[1]! - 330], 56),
          twinkle('twinkle-2', 20, [SC[0]! - 330, SC[1]! + 290], 36),
          seedFlash(SC, c.paper, 60),
        ],
        c,
      );
    },
  },
  {
    name: 'shipped',
    use: 'Finale: “shipped” check stamp with confetti',
    frames: 45,
    settle: 32,
    build: (tone) => {
      const c = toneColors(tone);
      const confetti = Array.from({ length: 8 }, (_, k) => {
        const a = ((-70 + k * 45) * Math.PI) / 180;
        const to: Vec = [Math.cos(a) * 430, Math.sin(a) * 430];
        const color = [c.volt, c.paper, c.secondary][k % 3]!;
        return group(
          `confetti-${k}`,
          [shape(`confetti-${k}`, { paths: [rect([26, 58], { r: 10 })], paints: [fill(color)] })],
          {
            p: tween(
              14 + (k % 4),
              16,
              [Math.cos(a) * 200, Math.sin(a) * 200] as Vec,
              to,
              EASE.outExpo,
            ),
            s: popScale(14 + (k % 4), { dur: 10 }),
            r: tween(14, 18, 0, (k % 2 ? 1 : -1) * (40 + 10 * k)),
          },
        );
      });
      return sticker(
        'shipped',
        tone,
        45,
        [
          shapeLayer({ name: 'confetti', transform: { p: SC } }, confetti),
          shapeLayer(
            {
              name: 'stamp',
              transform: {
                p: SC,
                s: popScale(0, { from: 30, dur: 14 }),
                r: tween(0, 18, -14, 6, EASE.outBack),
              },
            },
            [
              shape('stamp', {
                paths: [rect([640, 640], { r: 190 })],
                paints: [toneGradient(c, 320)],
              }),
              shape('stamp-inset', {
                paths: [rect([548, 548], { r: 150 })],
                trim: drawOn(6, 18),
                paints: [stroke(c.paper, { width: 12, opacity: 55 })],
              }),
              shape('check', {
                paths: [
                  path(
                    polyline([
                      [-150, 10],
                      [-46, 114],
                      [160, -100],
                    ]),
                  ),
                ],
                trim: drawOn(10, 14, EASE.outQuart),
                paints: [stroke(c.ink, { width: 112 }), stroke(c.paper, { width: 74 })],
              }),
            ],
          ),
          seedFlash(SC, c.paper, 60),
        ],
        c,
      );
    },
  },
];

function pip(name: string, p: Vec, color: string, at: number): ShapeItem {
  return group(
    name,
    [shape(name, { paths: [star({ points: 5, outer: 26, inner: 11 })], paints: [fill(color)] })],
    {
      p,
      s: popScale(at),
    },
  );
}

function burstPoints(n: number, outer: number, inner: number): Vec[] {
  return Array.from({ length: n * 2 }, (_, k): Vec => {
    const r = k % 2 === 0 ? outer : inner;
    const a = ((-90 + (180 / n) * k) * Math.PI) / 180;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}
