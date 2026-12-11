import { describe, expect, it, vi } from 'vitest';

import {
  encoderConfig,
  isDesktopUa,
  isRungId,
  ladderCandidates,
  parseRungOverride,
  probe,
  RUNG_SPECS,
  rungFor,
  rungIds,
  rungSize,
} from '@/video/codec-ladder';

const MAC_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/159.0 Safari/537.36';

const key = (r: { id: number; hardwareAcceleration: string }) =>
  `${r.id}/${r.hardwareAcceleration}`;

describe('rungs (plan §2.3)', () => {
  it('has the six rungs with their codec strings and bitrates', () => {
    expect(RUNG_SPECS.map((r) => [r.id, r.codec, r.bitrate])).toEqual([
      [1, 'avc1.640028', 10_000_000],
      [2, 'avc1.4D4028', 10_000_000],
      [3, 'avc1.42E028', 10_000_000],
      [4, 'avc1.64001F', 5_000_000],
      [5, 'avc1.4D401F', 5_000_000],
      [6, 'avc1.42E01F', 5_000_000],
    ]);
  });

  it('sizes rungs per ratio (even dimensions)', () => {
    expect(rungSize(1920, '9:16')).toEqual({ width: 1080, height: 1920 });
    expect(rungSize(1920, '16:9')).toEqual({ width: 1920, height: 1080 });
    expect(rungSize(1280, '9:16')).toEqual({ width: 720, height: 1280 });
    expect(rungSize(1280, '16:9')).toEqual({ width: 1280, height: 720 });
    expect(rungFor(6, '9:16')).toMatchObject({
      profile: 'baseline',
      level: '3.1',
      width: 720,
      height: 1280,
    });
  });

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

  it('?rung=N forces one rung (with its software retry on desktop for 1–3)', () => {
    expect(ladderCandidates('9:16', { desktop: true, rung: 2 }).map(key)).toEqual([
      '2/no-preference',
      '2/prefer-software',
    ]);
    expect(ladderCandidates('9:16', { desktop: true, rung: 6 }).map(key)).toEqual([
      '6/no-preference',
    ]);
    expect(ladderCandidates('9:16', { desktop: false, rung: 1 }).map(key)).toEqual([
      '1/no-preference',
    ]);
  });
});

describe('probe', () => {
  it('keeps supported candidates in order and logs every probe', async () => {
    const isSupported = vi.fn(async (cfg: VideoEncoderConfig) => {
      if (cfg.codec === 'avc1.4D4028') throw new Error('boom');
      return {
        supported: cfg.width === 720 || cfg.hardwareAcceleration === 'prefer-software',
        config: cfg,
      };
    });
    const { supported, log } = await probe('9:16', { desktop: true }, isSupported);
    expect(supported.map(key)).toEqual([
      '1/prefer-software',
      '3/prefer-software',
      '4/no-preference',
      '5/no-preference',
      '6/no-preference',
    ]);
    expect(log).toHaveLength(9);
    expect(log.filter((l) => l.supported === 'error')).toHaveLength(2);
    expect(rungIds(supported)).toEqual([1, 3, 4, 5, 6]);
  });

  it('reports nothing without VideoEncoder', async () => {
    const { supported, log } = await probe('16:9', { desktop: false }, null);
    expect(supported).toEqual([]);
    expect(log.every((l) => l.supported === false)).toBe(true);
  });
});

describe('overrides and UA', () => {
  it('parses ?rung=', () => {
    expect(parseRungOverride('?rung=4')).toBe(4);
    expect(parseRungOverride(new URLSearchParams('rung=1'))).toBe(1);
    expect(parseRungOverride('?rung=7')).toBeNull();
    expect(parseRungOverride('?rung=x')).toBeNull();
    expect(parseRungOverride('')).toBeNull();
    expect(parseRungOverride(null)).toBeNull();
    expect(isRungId(3)).toBe(true);
    expect(isRungId(2.5)).toBe(false);
  });

  it('detects desktop browsers', () => {
    expect(isDesktopUa(MAC_CHROME)).toBe(true);
    expect(isDesktopUa(WINDOWS)).toBe(true);
    expect(isDesktopUa(MAC_CHROME, 5)).toBe(false); // iPadOS
    expect(isDesktopUa(IPHONE)).toBe(false);
    expect(isDesktopUa(ANDROID)).toBe(false);
    expect(isDesktopUa('')).toBe(false);
  });
});
