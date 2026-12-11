/**
 * P09 acceptance (automated, no browser): every shipped Lottie file is ≤ 80 KB,
 * vector-only, expression-free and text-free.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { auditLottie, MAX_BYTES } from '../../../scripts/lottie/audit';
import { OUT_DIR } from '../../../scripts/lottie/build';

const files = readdirSync(OUT_DIR).filter((f) => f.endsWith('.json') && f !== 'manifest.json');

describe('public/lottie', () => {
  it.each(files)('%s passes the audit (≤ 80 KB, no raster/expressions/text)', (f) => {
    const text = readFileSync(join(OUT_DIR, f), 'utf8');
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_BYTES);
    expect(auditLottie(text)).toEqual([]);
  });
});
