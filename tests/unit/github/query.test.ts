import { describe, expect, it } from 'vitest';

import { WrappedError } from '@/core/errors';
import { buildVariables, WRAPPED_QUERY } from '@/server/github/query';

import { NOW } from './helpers';

describe('WRAPPED_QUERY', () => {
  it('never interpolates user input: the document is a constant with no search string', () => {
    expect(WRAPPED_QUERY).not.toMatch(/author:|is:pr|\$\{/);
  });
});

describe('buildVariables', () => {
  it('rejects anything that is not a valid login (no search-qualifier injection)', () => {
    for (const bad of ['', 'octo cat', 'a is:public', 'x/y', '-x', 'a'.repeat(40), 'octo"cat']) {
      expect(() => buildVariables(bad, NOW)).toThrow(WrappedError);
    }
    try {
      buildVariables('a b', NOW);
    } catch (e) {
      expect((e as WrappedError).code).toBe('INVALID_USERNAME');
    }
  });
});
