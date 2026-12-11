import { createElement, type ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatCountdown, UI } from '@/core/copy';
import type { WrappedErrorCode } from '@/core/errors';
import { Busy } from '@/components/states/Busy';
import { LowActivity } from '@/components/states/LowActivity';
import {
  caseSuggestion,
  DEFAULT_RETRY_AFTER,
  errorOutcome,
  invalidSuggestion,
  isTransientOutcome,
  outcomeFromError,
  outcomeOf,
  parseTransientDigest,
  transientDigest,
  transientError,
  type LookupResult,
  type StateOutcome,
} from '@/components/states/outcome';
import { secondsLeft } from '@/components/states/RateLimited';
import { StateView } from '@/components/states/StateView';
import { fixtureStats } from '../copy/helpers';

/** Renders and decodes the HTML entities React escapes, so `ui.ts` strings compare as-is. */
function html(el: ReactElement): string {
  return renderToString(el)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/<!-- -->/g, '');
}

const state = (o: StateOutcome) => html(createElement(StateView, { outcome: o }));

function fail(login: string, code: WrappedErrorCode, retryAfter?: number): LookupResult {
  return { ok: false, login, error: retryAfter === undefined ? { code } : { code, retryAfter } };
}

describe('outcome mapping', () => {
  it('maps every error code and the low-activity path', () => {
    const polyglot = fixtureStats('fixture-polyglot');
    const zero = fixtureStats('fixture-zero');
    expect(outcomeOf({ ok: true, login: 'fixture-polyglot', stats: polyglot }).kind).toBe('story');
    expect(outcomeOf({ ok: true, login: 'fixture-zero', stats: zero }).kind).toBe('low-activity');
    expect(outcomeOf(fail('-bad-', 'INVALID_USERNAME')).kind).toBe('invalid-username');
    expect(outcomeOf(fail('fixture-missing', 'NOT_FOUND')).kind).toBe('not-found');
    expect(outcomeOf(fail('fixture-org', 'IS_ORGANIZATION')).kind).toBe('organization');
    expect(outcomeOf(fail('fixture-ratelimited', 'RATE_LIMITED', 900))).toEqual({
      kind: 'rate-limited',
      login: 'fixture-ratelimited',
      retryAfter: 900,
    });
    expect(outcomeOf(fail('x', 'RATE_LIMITED'))).toMatchObject({ retryAfter: DEFAULT_RETRY_AFTER });
    expect(outcomeOf(fail('x', 'UPSTREAM_TIMEOUT'))).toMatchObject({
      kind: 'upstream-error',
      code: 'UPSTREAM_TIMEOUT',
    });
    expect(outcomeOf(fail('x', 'UPSTREAM_ERROR'))).toMatchObject({ kind: 'upstream-error' });
  });

  it('only rate-limited and upstream errors are transient (never ISR-cached)', () => {
    const transient = (['RATE_LIMITED', 'UPSTREAM_TIMEOUT', 'UPSTREAM_ERROR'] as const).map((c) =>
      isTransientOutcome(errorOutcome('x', c, 1)),
    );
    expect(transient).toEqual([true, true, true]);
    for (const c of ['INVALID_USERNAME', 'NOT_FOUND', 'IS_ORGANIZATION'] as const) {
      expect(isTransientOutcome(errorOutcome('x', c))).toBe(false);
    }
  });

  it('suggests a login for lenient inputs and case-only differences', () => {
    expect(invalidSuggestion('@octocat')).toBe('octocat');
    expect(invalidSuggestion('github.com/octocat')).toBe('octocat');
    expect(invalidSuggestion('-bad-')).toBeNull();
    expect(caseSuggestion('TORVALDS', ['torvalds'])).toBe('torvalds');
    expect(caseSuggestion('torvalds', ['torvalds'])).toBeNull();
    expect(caseSuggestion('someone', ['torvalds'])).toBeNull();
  });

  it('round-trips transient errors through the error digest', () => {
    expect(parseTransientDigest(transientDigest('RATE_LIMITED', 900))).toEqual({
      code: 'RATE_LIMITED',
      retryAfter: 900,
    });
    expect(parseTransientDigest(transientDigest('UPSTREAM_ERROR'))).toEqual({
      code: 'UPSTREAM_ERROR',
    });
    expect(parseTransientDigest('GITREEL_TRANSIENT;NOT_FOUND;')).toBeNull();
    expect(parseTransientDigest('12345')).toBeNull();
    expect(parseTransientDigest(undefined)).toBeNull();

    const err = transientError('RATE_LIMITED', 120);
    expect(err).toBeInstanceOf(Error);
    expect(outcomeFromError(err, 'octocat')).toEqual({
      kind: 'rate-limited',
      login: 'octocat',
      retryAfter: 120,
    });
    // A foreign error (redacted message, hashed digest) reads as a retryable upstream error.
    expect(outcomeFromError(Object.assign(new Error('x'), { digest: '987' }), 'a')).toEqual({
      kind: 'upstream-error',
      login: 'a',
      code: 'UPSTREAM_ERROR',
    });
  });
});

describe('state components (renderToString)', () => {
  it('INVALID_USERNAME', () => {
    const out = state(errorOutcome('-bad-', 'INVALID_USERNAME'));
    expect(out).toContain(UI.states.invalidUsername.title);
    expect(out).toContain(UI.states.invalidUsername.body);
    expect(out).toContain(UI.states.invalidUsername.action);
    const withSuggestion = state(errorOutcome('@octocat', 'INVALID_USERNAME'));
    expect(withSuggestion).toContain(UI.states.notFound.didYouMean('octocat'));
    expect(withSuggestion).toContain('href="/octocat"');
  });

  it('NOT_FOUND', () => {
    const out = state(errorOutcome('fixture-missing', 'NOT_FOUND'));
    expect(out).toContain(UI.states.notFound.title('fixture-missing'));
    expect(out).toContain(UI.states.notFound.body);
    expect(out).toContain(UI.states.notFound.action);
    expect(out).not.toContain('Did you mean');
    expect(state({ kind: 'not-found', login: 'TORVALDS', suggestion: 'torvalds' })).toContain(
      UI.states.notFound.didYouMean('torvalds'),
    );
  });

  it('IS_ORGANIZATION', () => {
    const out = state(errorOutcome('fixture-org', 'IS_ORGANIZATION'));
    expect(out).toContain(UI.states.organization.title('fixture-org'));
    expect(out).toContain(UI.states.organization.body);
    expect(out).toContain(UI.states.organization.action);
  });

  it('RATE_LIMITED shows the countdown from retryAfter', () => {
    const out = state(errorOutcome('fixture-ratelimited', 'RATE_LIMITED', 900));
    expect(out).toContain(UI.states.rateLimited.title);
    expect(out).toContain(UI.states.rateLimited.body);
    expect(out).toContain(UI.states.rateLimited.countdown(900));
    expect(out).toContain(`Try again in ${formatCountdown(900)}`);
    expect(out).toContain('disabled');
    expect(state(errorOutcome('x', 'RATE_LIMITED', 0))).toContain(UI.states.rateLimited.ready);
    expect(secondsLeft(900, 0, 1_500)).toBe(899);
    expect(secondsLeft(5, 0, 9_000)).toBe(0);
  });

  it('UPSTREAM_* offer a retry', () => {
    for (const code of ['UPSTREAM_ERROR', 'UPSTREAM_TIMEOUT'] as const) {
      const out = state(errorOutcome('x', code));
      expect(out).toContain(UI.states.upstreamError.title);
      expect(out).toContain(UI.states.upstreamError.body);
      expect(out).toContain(UI.states.upstreamError.action);
    }
  });

  it('low activity shows the private-contributions guide', () => {
    const zero = fixtureStats('fixture-zero');
    const out = html(createElement(LowActivity, { stats: zero, onWatch: () => {} }));
    const s = UI.states.lowActivity;
    expect(out).toContain(s.title);
    expect(out).toContain(zero.flags.hasRestricted ? s.bodyAlreadyIncluded : s.body);
    for (const step of s.steps) expect(out).toContain(step);
    expect(out).toContain(s.action);
    // Users who already count private contributions get the gentler body, no steps.
    const included = { ...zero, flags: { ...zero.flags, hasRestricted: true } };
    const out2 = html(createElement(LowActivity, { stats: included, onWatch: () => {} }));
    expect(out2).toContain(s.bodyAlreadyIncluded);
    expect(out2).not.toContain(s.steps[0]);
  });

  it('busy (FEATURED_ONLY)', () => {
    const out = html(createElement(Busy));
    expect(out).toContain(UI.states.busy.title);
    expect(out).toContain(UI.states.busy.action);
  });
});
