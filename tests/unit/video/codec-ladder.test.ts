import { describe, expect, it } from 'vitest';

import { encoderConfig, ladderCandidates, rungFor } from '@/video/codec-ladder';

const key = (r: { id: number; hardwareAcceleration: string }) =>
  `${r.id}/${r.hardwareAcceleration}`;

describe('rungs (plan §2.3)', () => {
  it('builds the encoder config of §2.3', () => {
    expect(encoderConfig(rungFor(1, '16:9', 'prefer-software'))).toEqual({
      codec: 'avc1.640028',
      width: 1920,
      height: 1080,
      bitrate: 10_000_000,
      framerate: 30,
      bitrateMode: 'variable',
      latencyMode: 'quality',
      hardwareAcceleration: 'prefer-software',
      avc: { format: 'avc' },
    });
  });
});

describe('ladderCandidates', () => {
  it('desktop: 1–3, then 1–3 prefer-software, then 4–6', () => {
    expect(ladderCandidates('9:16', { desktop: true }).map(key)).toEqual([
      '1/no-preference',
      '2/no-preference',
      '3/no-preference',
      '1/prefer-software',
      '2/prefer-software',
      '3/prefer-software',
      '4/no-preference',
      '5/no-preference',
      '6/no-preference',
    ]);
  });

  it('mobile: no software retries', () => {
    expect(ladderCandidates('9:16', { desktop: false }).map(key)).toEqual([
      '1/no-preference',
      '2/no-preference',
      '3/no-preference',
      '4/no-preference',
      '5/no-preference',
      '6/no-preference',
    ]);
  });
});
