import { describe, expect, it } from 'vitest';

import { DEFAULT_FIXTURES, loadStats, preview } from '../../../scripts/copy-preview';

describe('pnpm copy:preview', () => {
  it('prints every variant for the 5 default fixtures in both tones', () => {
    expect(DEFAULT_FIXTURES).toHaveLength(5);
    for (const mid of [false, true]) {
      for (const name of DEFAULT_FIXTURES) {
        const out = preview(loadStats(name, mid), ['clean', 'roast']);
        expect(out).toContain(`@fixture-${name}`);
        expect(out).toContain('── CLEAN');
        expect(out).toContain('── ROAST');
        expect(out).toContain('▶');
        expect(out.match(/\[caption\]/g)).toHaveLength(2);
      }
    }
  });

  it('rejects non-user fixtures', () => {
    expect(() => loadStats('org', false)).toThrow(/not a user fixture/);
  });
});
