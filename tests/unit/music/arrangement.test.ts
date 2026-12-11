import { describe, expect, it } from 'vitest';

import { sections } from '../../../scripts/music/arrangement.ts';
import { CUES } from '../../../src/render/timeline.ts';

describe('structure follows the timeline cues', () => {
  it('full track sections match CUES', () => {
    expect(sections('full').map((s) => [s.kind, s.start, s.end])).toEqual([
      ['intro', 0, CUES.drop],
      ['drop', CUES.drop, CUES.groove],
      ['groove', CUES.groove, CUES.build],
      ['build', CUES.build, CUES.hit],
      ['peak', CUES.hit, CUES.outro],
      ['outro', CUES.outro, CUES.end],
    ]);
  });
});
