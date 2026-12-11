/**
 * Golden frames for the Tier C compositor with the P08 placeholder scenes (pinned via
 * `?scenes=placeholder`, so they stay valid after P13/P14 swap real scenes in). P13/P14
 * add their own specs with `expectGolden` and tag titles `@golden` so
 * `pnpm golden:update` refreshes them too.
 *
 * Goldens are machine-specific (font rasterization): regenerate on the reference Mac
 * with `pnpm golden:update` after an intended visual change and review the diff.
 */
import { test } from '@playwright/test';

import { expectGolden, openScenes, type SceneQuery } from './harness';

interface Case extends SceneQuery {
  name: string;
  t: number;
}

const CASES: Case[] = [
  // Counter mid-roll (odometer digits), both ratios.
  {
    name: 'p08/opener-counter-9x16-clean',
    fixture: 'fixture-polyglot',
    ratio: '9:16',
    tone: 'clean',
    t: 1.75,
  },
  {
    name: 'p08/opener-counter-16x9-clean',
    fixture: 'fixture-polyglot',
    ratio: '16:9',
    tone: 'clean',
    t: 1.75,
  },
  // Inside the Heatwave → Streak crossfade.
  {
    name: 'p08/transition-heatwave-streak-9x16-roast',
    fixture: 'fixture-polyglot',
    ratio: '9:16',
    tone: 'roast',
    t: 8.8,
  },
  {
    name: 'p08/finale-16x9-roast',
    fixture: 'fixture-polyglot',
    ratio: '16:9',
    tone: 'roast',
    t: 27,
  },
  // Low-activity variant.
  { name: 'p08/quiet-9x16-clean', fixture: 'fixture-zero', ratio: '9:16', tone: 'clean', t: 5 },
  // Worst-case copy and 7-digit numbers.
  {
    name: 'p08/stress-stack-16x9-roast',
    fixture: 'fixture-stress',
    ratio: '16:9',
    tone: 'roast',
    t: 15.25,
  },
];

test.describe('@golden P08 placeholders (Tier C)', () => {
  for (const c of CASES) {
    test(c.name, async ({ page }) => {
      await openScenes(page, { ...c, tier: 'C', placeholders: true });
      await expectGolden(page, c.name, c.t);
    });
  }
});
