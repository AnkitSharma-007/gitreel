import { describe, expect, it } from 'vitest';

import { APP_NAME, TARGET_YEAR } from '@/config/app';
import { exportFileName, planExport } from '@/video/export-client';
import type { Capabilities } from '@/video/types';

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
