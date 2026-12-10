/**
 * Error taxonomy shared by the API, page states and tests (plan §1.3).
 *
 * FROZEN CONTRACT (owner P02).
 */

export type WrappedErrorCode =
  | 'INVALID_USERNAME' // 400: fails the login regex
  | 'NOT_FOUND' // 404: repositoryOwner == null (negative-cached 1 h)
  | 'IS_ORGANIZATION' // 422: __typename === 'Organization' (negative-cached 24 h)
  | 'RATE_LIMITED' // 429: all pool tokens exhausted or our per-IP limiter; has retryAfter
  | 'UPSTREAM_TIMEOUT' // 504: timeout after retry
  | 'UPSTREAM_ERROR'; // 502: GitHub 5xx / GraphQL errors

export const WRAPPED_ERROR_STATUS = {
  INVALID_USERNAME: 400,
  NOT_FOUND: 404,
  IS_ORGANIZATION: 422,
  RATE_LIMITED: 429,
  UPSTREAM_TIMEOUT: 504,
  UPSTREAM_ERROR: 502,
} as const satisfies Record<WrappedErrorCode, number>;

export const WRAPPED_ERROR_CODES = Object.keys(WRAPPED_ERROR_STATUS) as WrappedErrorCode[];

/** The JSON error shape of `/api/wrapped/[username]` (`{ ok: false, error }`). */
export interface WrappedErrorPayload {
  code: WrappedErrorCode;
  /** Seconds until a retry makes sense (`RATE_LIMITED` only). */
  retryAfter?: number;
}

export interface WrappedErrorOptions {
  message?: string;
  /** Seconds. Rounded up to a whole non-negative number. */
  retryAfter?: number;
  cause?: unknown;
}

export class WrappedError extends Error {
  readonly code: WrappedErrorCode;
  readonly httpStatus: number;
  /** Whole seconds, only set when provided (normally for `RATE_LIMITED`). */
  readonly retryAfter?: number;

  constructor(code: WrappedErrorCode, options: WrappedErrorOptions = {}) {
    super(
      options.message ?? code,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = 'WrappedError';
    this.code = code;
    this.httpStatus = WRAPPED_ERROR_STATUS[code];
    if (options.retryAfter !== undefined && Number.isFinite(options.retryAfter)) {
      this.retryAfter = Math.max(0, Math.ceil(options.retryAfter));
    }
  }

  toPayload(): WrappedErrorPayload {
    return this.retryAfter === undefined
      ? { code: this.code }
      : { code: this.code, retryAfter: this.retryAfter };
  }
}

export function isWrappedError(e: unknown): e is WrappedError {
  return e instanceof WrappedError;
}

export function isWrappedErrorCode(v: unknown): v is WrappedErrorCode {
  return typeof v === 'string' && Object.hasOwn(WRAPPED_ERROR_STATUS, v);
}

/** Errors worth serving a stale cache entry for (plan §1.3). */
export function isTransientErrorCode(code: WrappedErrorCode): boolean {
  return code === 'RATE_LIMITED' || code === 'UPSTREAM_TIMEOUT' || code === 'UPSTREAM_ERROR';
}
