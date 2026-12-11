/**
 * P13 acceptance (Node): scenes 1–4 never overflow `fitText` and keep every text box in
 * the safe rect (every fixture × tone × ratio, pessimistic glyph metrics), and the
 * counter landing / burst, the drop and the Roast line sit on their `CUES` (±1 frame).
 */
import { describe, expect, it } from 'vitest';

import { opener, openerBurst, openerCounterProgress } from '@/render/scenes/01-opener';
import { heatwave } from '@/render/scenes/02-heatwave';
import { streak, streakRoastLine } from '@/render/scenes/03-streak';
import { stack } from '@/render/scenes/04-stack';
import { buildRenderInput } from '@/render/input';
import { rectInside, safeRect } from '@/render/layout';
import { CUES, FPS, inTransition, locate, SCENES } from '@/render/timeline';
import type { SceneModule } from '@/render/types';
import { fixtureStats, userFixtures } from '../helpers';
import { wideCtx, withReports } from './fakes';

const MODULES = [opener, heatwave, streak, stack] as unknown as SceneModule[];

describe('P13 scenes 1–4', () => {
  it('no fitText overflow; every text box inside the safe rect', () => {
    for (const name of userFixtures()) {
      const stats = fixtureStats(name);
      for (const tone of ['clean', 'roast'] as const) {
        for (const ratio of ['9:16', '16:9'] as const) {
          const base = buildRenderInput(stats, tone, ratio, 'A');
          const safe = safeRect(base.layout);
          const mods = stats.flags.lowActivity ? MODULES.slice(0, 1) : MODULES;
          for (const m of mods) {
            const w = SCENES.full.find((s) => s.id === m.id)!;
            for (const tier of ['A', 'C'] as const) {
              const { input, reports } = withReports({ ...base, tier });
              const layout = m.layout(input.layout, input);
              for (const t of [0.6, 1.5, m.heroTime, w.duration - 0.01]) {
                const { ctx } = wideCtx();
                m.draw2dBackground(ctx, input, t, layout);
                m.draw2d(ctx, input, t, layout);
              }
              expect(reports.length, `${name} ${m.id}`).toBeGreaterThan(0);
              for (const r of reports) {
                const where = `${name} ${tone} ${ratio} tier ${tier} ${r.key}`;
                expect(r.overflow, where).toBe(false);
                expect(rectInside(r.box, safe), where).toBe(true);
              }
            }
          }
        }
      }
    }
  });

  it('cues: counter land + burst at 2.5 s, drop at 3.0 s, Roast line at 11.0 s (±1 frame)', () => {
    const land = CUES.counterLand * FPS;
    expect(openerCounterProgress((land - 1) / FPS)).toBeLessThan(1);
    expect(openerCounterProgress(land / FPS)).toBe(1);
    expect(openerBurst((land - 1) / FPS)).toBe(0);
    expect(openerBurst(land / FPS)).toBeGreaterThan(0);

    const drop = CUES.drop * FPS;
    expect(inTransition((drop - 1) / FPS, 'full')?.toId).toBe('heatwave');
    expect(locate(drop / FPS, 'full')).toMatchObject({ sceneId: 'heatwave', tLocal: 0 });

    const roast = CUES.roastLine * FPS;
    const start = SCENES.full.find((s) => s.id === 'streak')!.start;
    expect(streakRoastLine((roast - 1) / FPS - start)).toBeLessThan(1);
    expect(streakRoastLine(roast / FPS - start)).toBe(1);
  });
});
