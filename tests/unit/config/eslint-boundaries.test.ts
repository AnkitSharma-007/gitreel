/**
 * Proves the import-boundary rules in eslint.config.mjs actually fire, by linting
 * deliberately forbidden fixture snippets (never written to disk) at paths inside
 * each restricted folder.
 */
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const cwd = fileURLToPath(new URL('../../../', import.meta.url));
let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({ cwd });
});

async function ruleIds(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map((m) => m.ruleId ?? `fatal: ${m.message}`);
}

describe('src/core is pure', () => {
  it('rejects React', async () => {
    expect(
      await ruleIds(
        'src/core/__fixture__.ts',
        "import { useState } from 'react';\nexport const f = useState;\n",
      ),
    ).toContain('no-restricted-imports');
  });

  it('rejects Node built-ins (bare and node: prefixed)', async () => {
    expect(
      await ruleIds(
        'src/core/__fixture__.ts',
        "import { readFileSync } from 'node:fs';\nexport const f = readFileSync;\n",
      ),
    ).toContain('no-restricted-imports');
    expect(
      await ruleIds(
        'src/core/__fixture__.ts',
        "import path from 'path';\nexport const f = path;\n",
      ),
    ).toContain('no-restricted-imports');
  });

  it('rejects project folders outside core/config, even via relative paths', async () => {
    expect(
      await ruleIds(
        'src/core/__fixture__.ts',
        "import Home from '../../app/page';\nexport const f = Home;\n",
      ),
    ).toContain('import/no-restricted-paths');
  });

  it('rejects clock reads and Math.random', async () => {
    const ids = await ruleIds(
      'src/core/__fixture__.ts',
      'export const a = Math.random();\nexport const b = Date.now();\nexport const c = new Date();\n',
    );
    expect(ids.filter((id) => id === 'no-restricted-properties')).toHaveLength(2);
    expect(ids).toContain('no-restricted-syntax');
  });

  it('allows config imports and explicit dates', async () => {
    expect(
      await ruleIds(
        'src/core/__fixture__.ts',
        "import { TARGET_YEAR } from '@/config/app';\nexport const y = TARGET_YEAR;\nexport const d = new Date(0);\n",
      ),
    ).toEqual([]);
  });
});

describe('heavy libraries stay in their folders', () => {
  const three = "import * as THREE from 'three';\nexport const t = THREE;\n";
  const lottie =
    "import { DotLottie } from '@lottiefiles/dotlottie-web';\nexport const l = DotLottie;\n";
  const mux = "import { Output } from 'mediabunny';\nexport const o = Output;\n";

  it('three: only src/render/gpu/**', async () => {
    expect(await ruleIds('src/render/__fixture__.ts', three)).toContain('no-restricted-imports');
    expect(await ruleIds('src/components/__fixture__.ts', three)).toContain(
      'no-restricted-imports',
    );
    expect(await ruleIds('src/render/gpu/__fixture__.ts', three)).toEqual([]);
  });

  it('dotLottie: only src/render/lottie/**', async () => {
    expect(await ruleIds('src/render/gpu/__fixture__.ts', lottie)).toContain(
      'no-restricted-imports',
    );
    expect(await ruleIds('src/render/lottie/__fixture__.ts', lottie)).toEqual([]);
  });

  it('mediabunny: only src/video/**', async () => {
    expect(await ruleIds('src/render/__fixture__.ts', mux)).toContain('no-restricted-imports');
    expect(await ruleIds('app/__fixture__.ts', mux)).toContain('no-restricted-imports');
    expect(await ruleIds('src/video/__fixture__.ts', mux)).toEqual([]);
  });

  it('rejected dependencies are banned everywhere', async () => {
    expect(
      await ruleIds(
        'src/video/__fixture__.ts',
        "import { renderMedia } from '@remotion/web-renderer';\nexport const r = renderMedia;\n",
      ),
    ).toContain('no-restricted-imports');
  });
});

describe('src/render stays worker-safe', () => {
  it('rejects React/Next and server code', async () => {
    expect(
      await ruleIds(
        'src/render/__fixture__.ts',
        "import { useRef } from 'react';\nexport const r = useRef;\n",
      ),
    ).toContain('no-restricted-imports');
    expect(
      await ruleIds('src/render/gpu/__fixture__.ts', "import 'server-only';\nexport {};\n"),
    ).toContain('no-restricted-imports');
  });
});
