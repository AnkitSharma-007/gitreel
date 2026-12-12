/**
 * Structured server logging: one JSON object per line on `console.*`.
 *
 * Privacy rules (plan §1.4; README "Privacy"):
 * - never log tokens, keys or secrets: fields whose name looks secret are replaced
 *   by `[redacted]` before printing;
 * - no PII beyond the GitHub login: callers must not pass IP addresses, user agents
 *   or request headers. Fields named like those are redacted too, as a safety net.
 *
 * The `Logger` signature matches P04's `GitHubLogger`, so a `Logger` can be passed
 * straight to `LiveGitHubSource` and the token pool.
 */
import 'server-only';

export type LogLevel = 'info' | 'warn' | 'error';

export type LogFields = Record<string, unknown>;

export type Logger = (level: LogLevel, event: string, fields?: LogFields) => void;

/** Field names that must never reach the logs. Matched case-insensitively. */
const REDACTED_FIELD =
  /token|secret|password|authorization|cookie|private.?key|^ip$|ipaddress|user.?agent|^headers$/i;

export const REDACTED = '[redacted]';

/** Copies `fields`, replacing secret-looking values and turning `Error`s into messages. */
export function sanitizeFields(fields: LogFields): LogFields {
  const out: LogFields = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (REDACTED_FIELD.test(k)) out[k] = REDACTED;
    else if (v instanceof Error) out[k] = v.message;
    else out[k] = v;
  }
  return out;
}

/** A logger that prints `{ level, scope, event, ...fields }` JSON lines. */
export function createLogger(scope: string): Logger {
  return (level, event, fields = {}) => {
    const line = JSON.stringify({ level, scope, event, ...sanitizeFields(fields) });
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.info(line);
  };
}

export const silentLogger: Logger = () => {};

/** The default logger for the Wrapped pipeline (cache, service, routes). */
export const serverLog: Logger = createLogger('wrapped');
