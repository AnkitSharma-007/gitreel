/**
 * P10: the three-free parts of the GPU layer: transition mapping and Lottie asset metadata.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { TRANSITION_INTO } from '@/render/gpu/transitions';
import { LOTTIE_FPS, lottieMeta } from '@/render/lottie/assets';

describe('transitions', () => {
  it('follows the §5.4 picks: zoom-blur into Heatwave, chroma split into Archetype, wipes', () => {
    expect(TRANSITION_INTO.heatwave.kind).toBe('zoom-blur');
    expect(TRANSITION_INTO.archetype.kind).toBe('chroma-split');
    expect(TRANSITION_INTO.streak.kind).toBe('luma-wipe');
    for (const s of Object.values(TRANSITION_INTO)) {
      const len = Math.hypot(s.dir[0], s.dir[1]);
      expect(len === 0 || Math.abs(len - 1) < 1e-9).toBe(true);
    }
  });
});

describe('lottie assets', () => {
  const manifest = JSON.parse(
    readFileSync(path.join(process.cwd(), 'public', 'lottie', 'manifest.json'), 'utf8'),
  ) as {
    fps: number;
    assets: {
      id: string;
      url: string;
      size: number;
      frames: number;
      settle: number;
      loop: [number, number] | null;
    }[];
  };

  it('mirrors manifest.json for every asset', () => {
    expect(manifest.fps).toBe(LOTTIE_FPS);
    for (const a of manifest.assets) {
      expect(lottieMeta(a.id), a.id).toEqual({
        frames: a.frames,
        settle: a.settle,
        loop: a.loop,
        size: a.size,
      });
    }
    expect(lottieMeta('nope')).toBeNull();
  });
});
