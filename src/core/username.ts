/**
 * GitHub login validation and normalization (plan §1.2 steps 1–2).
 */
import { WrappedError } from './errors';

/** GitHub's login rule: 1–39 chars, alphanumeric or single inner hyphens. */
export const LOGIN_REGEX = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
export const LOGIN_MAX_LENGTH = 39;

export function isValidLogin(login: unknown): login is string {
  return typeof login === 'string' && LOGIN_REGEX.test(login);
}

/** Lowercase form used in cache keys and fixture file names. Assumes a valid login. */
export function normalizeLogin(login: string): string {
  return login.toLowerCase();
}

/** Throws `INVALID_USERNAME` unless `login` passes the regex. Returns it unchanged. */
export function assertValidLogin(login: unknown): string {
  if (!isValidLogin(login)) {
    throw new WrappedError('INVALID_USERNAME', { message: 'invalid GitHub username' });
  }
  return login;
}

/**
 * Lenient parse of what a person types into the username box: trims whitespace and
 * accepts `@login`, `github.com/login` and `https://github.com/login/` forms.
 * Returns the login (case preserved) or `null` if it is not a valid login.
 */
export function parseLoginInput(input: string): string | null {
  let s = input.trim();
  s = s.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '');
  s = s.replace(/^@/, '');
  s = s.replace(/\/+$/, '');
  return isValidLogin(s) ? s : null;
}
