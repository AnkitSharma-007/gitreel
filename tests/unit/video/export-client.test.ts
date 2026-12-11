import { describe, expect, it } from 'vitest';

import { APP_NAME, TARGET_YEAR } from '@/config/app';
import { exportFileName, MUSIC_URL, parseExportFlags, planExport } from '@/video/export-client';
import { ExportError, isExportError, type Capabilities } from '@/video/types';

const CAPS: Capabilities = {
  webcodecs: true,
  h264: { '9:16': [1, 2, 3, 4, 5, 6], '16:9': [1, 2, 3, 4, 5, 6] },
  workerGpu: true,
  shareFiles: false,
  inAppBrowser: null,
  tier: 'A',
  renderTier: 'A',
  exportPath: 'worker',
  reasons: [],
};

describe('parseExportFlags', () => {
  it('parses every debug flag', () => {
    expect(
      parseExportFlags('?worker=0&rung=4&tier=lite&failEncoderAt=100&loseContextAt=45'),
    ).toEqual({
      worker: false,
      rung: 4,
      tier: 'C',
      failEncoderAt: 100,
      loseContextAt: 45,
    });
    expect(parseExportFlags('?worker=1&tier=cards')).toEqual({ worker: true, tier: 'D' });
  });

  it('ignores invalid or missing values', () => {
    expect(
      parseExportFlags('?worker=maybe&rung=9&failEncoderAt=-1&loseContextAt=x&tier=z'),
    ).toEqual({});
    expect(parseExportFlags('?failEncoderAt=')).toEqual({});
    expect(parseExportFlags('')).toEqual({});
    expect(parseExportFlags(null)).toEqual({});
  });
});

describe('exportFileName', () => {
  it('follows {app}-{year}-{login}-{ratio}.mp4', () => {
    const app = APP_NAME.toLowerCase();
    expect(exportFileName('Octocat', '9:16')).toBe(`${app}-${TARGET_YEAR}-octocat-9x16.mp4`);
    expect(exportFileName('a-b', '16:9')).toBe(`${app}-${TARGET_YEAR}-a-b-16x9.mp4`);
    expect(exportFileName('x', '9:16', 'png')).toBe(`${app}-${TARGET_YEAR}-x-9x16.png`);
    expect(exportFileName('', '9:16')).toBe(`${app}-${TARGET_YEAR}-user-9x16.mp4`);
  });
});

describe('planExport', () => {
  it('uses the capabilities by default', () => {
    expect(planExport(CAPS, {})).toEqual({ tier: 'A', path: 'worker' });
    expect(planExport({ ...CAPS, tier: 'B', renderTier: 'B', exportPath: 'main' }, {})).toEqual({
      tier: 'B',
      path: 'main',
    });
  });

  it('applies ?worker= and ?tier= overrides', () => {
    expect(planExport(CAPS, { worker: false })).toEqual({ tier: 'A', path: 'main' });
    expect(planExport(CAPS, { tier: 'C' })).toEqual({ tier: 'C', path: 'worker' });
    expect(planExport(CAPS, { tier: 'B' })).toEqual({ tier: 'B', path: 'main' });
    expect(planExport({ ...CAPS, exportPath: 'main' }, { tier: 'A' })).toEqual({
      tier: 'A',
      path: 'worker',
    });
  });

  it('routes to cards without WebCodecs or H.264', () => {
    expect(planExport({ ...CAPS, webcodecs: false }, {})).toEqual({
      cards: true,
      code: 'no-webcodecs',
    });
    expect(planExport(CAPS, { tier: 'D' })).toEqual({ cards: true, code: 'no-webcodecs' });
    expect(
      planExport({ ...CAPS, tier: 'D', exportPath: 'cards', h264: { '9:16': [], '16:9': [] } }, {}),
    ).toEqual({ cards: true, code: 'no-h264' });
  });
});

describe('contract bits', () => {
  it('music URLs are the year-agnostic P07 files', () => {
    expect(MUSIC_URL).toEqual({ full: '/audio/music-28s.m4a', low: '/audio/music-16s.m4a' });
  });

  it('ExportError carries a code; cancelled is an AbortError', () => {
    const c = new ExportError('cancelled', 'x');
    expect(c.name).toBe('AbortError');
    expect(c.code).toBe('cancelled');
    expect(isExportError(c)).toBe(true);
    expect(new ExportError('no-h264', 'y').name).toBe('ExportError');
    expect(isExportError(new Error('z'))).toBe(false);
  });
});
