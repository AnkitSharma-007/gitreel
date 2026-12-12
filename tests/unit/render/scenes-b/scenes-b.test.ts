/**
 * P14 acceptance (Node): Impact, Archetype, Finale and the low-activity guide never
 * overflow `fitText` and keep every text box in the safe rect (every fixture × tone ×
 * ratio × tier A/C, pessimistic glyph metrics); the finale at t = 27.5 s draws every
 * text block at ≥ 28 logical px; tile flips, the hit and the watermark sit on their
 * cues (±1 frame) in both stories.
 */
import { describe, expect, it } from 'vitest';

import { impact, impactTile } from '@/render/scenes/05-impact';
import { archetype, archetypeHit } from '@/render/scenes/06-archetype';
import { finale, FINALE_MIN_TEXT, finaleWatermark } from '@/render/scenes/07-finale';
import { quiet } from '@/render/scenes/low-activity';
import { buildRenderInput } from '@/render/input';
import { rectInside, safeRect } from '@/render/layout';
import {
  BEAT,
  CUES,
  FPS,
  LOW_ACTIVITY_CUES,
  locate,
  SCENES,
  type TimelineVariant,
} from '@/render/timeline';
import type { SceneModule, TextReport } from '@/render/types';
import { fixtureStats, userFixtures } from '../helpers';
import { wideCtx, withReports } from '../scenes-a/fakes';

const FULL = [impact, archetype, finale] as unknown as SceneModule[];
const LOW = [quiet, archetype, finale] as unknown as SceneModule[];

/** Scene-local time of global frame `f`, asserting which scene it falls in. */
function local(f: number, variant: TimelineVariant, id: string): number {
  const loc = locate(f / FPS, variant);
  expect(loc.sceneId, `frame ${f}`).toBe(id);
  return loc.tLocal;
}

describe('P14 scenes 5–7 + low-activity', () => {
  it('no fitText overflow; text inside the safe rect; finale legible at 34.9 s', () => {
    let legibility = 0;
    for (const name of userFixtures()) {
      const stats = fixtureStats(name);
      const variant: TimelineVariant = stats.flags.lowActivity ? 'low-activity' : 'full';
      for (const tone of ['clean', 'roast'] as const) {
        for (const ratio of ['9:16', '16:9'] as const) {
          const base = buildRenderInput(stats, tone, ratio, 'A');
          const safe = safeRect(base.layout);
          for (const m of variant === 'full' ? FULL : LOW) {
            const w = SCENES[variant].find((s) => s.id === m.id)!;
            for (const tier of ['A', 'C'] as const) {
              const { input, reports } = withReports({ ...base, tier });
              const layout = m.layout(input.layout, input);
              const draw = (t: number) => {
                const { ctx } = wideCtx();
                m.draw2dBackground(ctx, input, t, layout);
                m.draw2d(ctx, input, t, layout);
              };
              for (const t of [0.6, 1.5, m.heroTime, w.duration - 0.01]) draw(t);
              expect(reports.length, `${name} ${m.id}`).toBeGreaterThan(0);
              for (const r of reports) {
                const where = `${name} ${tone} ${ratio} tier ${tier} ${r.key}`;
                expect(r.overflow, where).toBe(false);
                expect(rectInside(r.box, safe), where).toBe(true);
              }
              if (m.id === 'finale' && variant === 'full') {
                // t = 34.9 s global (the hero frame): every block ≥ 28 logical px (legible at 50 % scale).
                const at: TextReport[] = [];
                const sink = { ...input, debug: { text: (r: TextReport) => at.push(r) } };
                const tLocal = local(34.9 * FPS, 'full', 'finale');
                m.draw2d(wideCtx().ctx, sink, tLocal, layout);
                expect(at.some((r) => r.key === 'finale.watermark')).toBe(true);
                for (const r of at) {
                  expect(r.size, `${name} ${tone} ${ratio} ${r.key}`).toBeGreaterThanOrEqual(
                    FINALE_MIN_TEXT,
                  );
                }
                legibility++;
              }
            }
          }
        }
      }
    }
    expect(legibility).toBeGreaterThan(0);
  });

  it('cues: tile flips on beats, the hit at 29.0 s / 9.0 s, watermark at 33.5 s / 14.0 s (±1 frame)', () => {
    // Tile i starts flipping on beat i of Impact (23.0, 23.5, 24.0, 24.5 s).
    for (let i = 0; i < 4; i++) {
      const beat = Math.round((CUES.build + i * BEAT) * FPS);
      expect(impactTile(local(beat, 'full', 'impact'), i)).toBe(0);
      expect(impactTile(local(beat + 1, 'full', 'impact'), i)).toBeGreaterThan(0);
    }

    for (const [variant, hit] of [
      ['full', CUES.hit],
      ['low-activity', LOW_ACTIVITY_CUES.hit],
    ] as const) {
      const f = Math.round(hit * FPS);
      expect(locate((f - 1) / FPS, variant).transition?.toId).toBe('archetype');
      expect(archetypeHit(local(f, variant, 'archetype'))).toBe(1);
      expect(archetypeHit(local(f + 1, variant, 'archetype'))).toBeLessThan(1);
      expect(archetypeHit(local(f + 9, variant, 'archetype'))).toBe(0);
    }

    for (const [variant, rv, wm] of [
      ['full', 'full', CUES.watermark],
      ['low-activity', 'low', LOW_ACTIVITY_CUES.watermark],
    ] as const) {
      const f = Math.round(wm * FPS);
      expect(finaleWatermark(local(f - 1, variant, 'finale'), rv).alpha).toBe(0);
      expect(finaleWatermark(local(f, variant, 'finale'), rv).alpha).toBe(1);
    }
  });
});
