import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { findYearLiterals, scanRepo } from '../../../scripts/check-year-literals';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

describe('findYearLiterals', () => {
  it('flags 2020–2099 as whole words', () => {
    expect(findYearLiterals('const x = 2027;', 'a.ts')).toMatchObject([
      { file: 'a.ts', line: 1, column: 11, match: '2027' },
    ]);
    expect(findYearLiterals('`Your 2099 wrapped`', 'a.ts')).toHaveLength(1);
    expect(findYearLiterals('// copyright 2020', 'a.ts')).toHaveLength(1);
  });

  it('ignores non-years and longer numbers', () => {
    expect(findYearLiterals('const a = 2019; const b = 2100; const c = 20261;', 'a.ts')).toEqual(
      [],
    );
    expect(findYearLiterals("color: '#2026AB'; const d = 2_048;", 'a.ts')).toEqual([]);
  });

  it('has no allow-list escape hatch', () => {
    expect(findYearLiterals('const x = 2027; // check-years-ignore', 'a.ts')).toHaveLength(1);
  });
});

describe('scanRepo', () => {
  let tmp: string | undefined;
  afterEach(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    tmp = undefined;
  });

  const put = (root: string, rel: string, text: string) => {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };

  it('fails on a year in src/ or app/, allows only src/config/app.ts', () => {
    tmp = mkdtempSync(join(tmpdir(), 'check-years-'));
    put(tmp, 'src/config/app.ts', 'export const TARGET_YEAR = 2026;\n');
    put(tmp, 'src/core/x.ts', 'export const ok = 1;\nconst x = 2027;\n');
    put(tmp, 'app/page.tsx', 'export default () => "Wrapped 2030";\n');
    put(tmp, 'scripts/other.ts', 'const ignored = 2027;\n');
    put(tmp, 'src/render/font.woff2', 'binary 2027');

    const hits = scanRepo(tmp);
    expect(hits.map((h) => `${h.file}:${h.line}:${h.match}`).sort()).toEqual([
      'app/page.tsx:1:2030',
      'src/core/x.ts:2:2027',
    ]);
  });

  it('passes on this repository', () => {
    expect(scanRepo(repoRoot)).toEqual([]);
  });
});
