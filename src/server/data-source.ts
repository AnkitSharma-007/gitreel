/**
 * Data-source factory: `GITHUB_DATA_MODE` → `FixtureSource` | `LiveGitHubSource`.
 *
 * Mode resolution:
 * - `GITHUB_DATA_MODE=live` or `fixtures` wins;
 * - unset (or anything else): `live` when GitHub credentials are configured
 *   (`GITHUB_TOKENS` or `GITHUB_APP_CLIENT_ID`), else `fixtures`.
 *
 * Each implementation is imported lazily, so fixtures mode never loads the token pool
 * and live mode never touches the fixture files. The binding is built once per process.
 */
import 'server-only';
import type { TokenProvider, WrappedDataSource } from './contracts';
import { serverLog, type Logger } from './log';

export type DataMode = 'live' | 'fixtures';

export interface DataModeEnv {
  GITHUB_DATA_MODE?: string | undefined;
  GITHUB_TOKENS?: string | undefined;
  GITHUB_APP_CLIENT_ID?: string | undefined;
}

/** A source plus the token provider to call it with. */
export interface DataBinding {
  source: WrappedDataSource;
  tokens: TokenProvider;
}

export function dataModeFromEnv(env: DataModeEnv = process.env as DataModeEnv): DataMode {
  const mode = env.GITHUB_DATA_MODE?.trim().toLowerCase();
  if (mode === 'live' || mode === 'fixtures') return mode;
  const hasCredentials = Boolean(env.GITHUB_TOKENS?.trim() || env.GITHUB_APP_CLIENT_ID?.trim());
  return hasCredentials ? 'live' : 'fixtures';
}

/**
 * Token provider for fixtures mode. `FixtureSource` ignores tokens, so this one is
 * never asked for one; if it is, that is a wiring bug.
 */
export const FIXTURE_TOKENS: TokenProvider = Object.freeze({
  scope: 'public' as const,
  acquire: () => Promise.reject(new Error('fixtures mode has no GitHub tokens')),
});

/** Builds a binding for `mode`. Live mode throws a config `Error` without credentials. */
export async function createDataBinding(
  mode: DataMode,
  log: Logger = serverLog,
): Promise<DataBinding> {
  if (mode === 'fixtures') {
    const { FixtureSource } = await import('./github/fixture-source');
    return { source: new FixtureSource(), tokens: FIXTURE_TOKENS };
  }
  const [{ LiveGitHubSource }, { getPoolTokenProvider }] = await Promise.all([
    import('./github/live-source'),
    import('./github/token-provider'),
  ]);
  return { source: new LiveGitHubSource({ log }), tokens: getPoolTokenProvider() };
}

let binding: Promise<DataBinding> | null = null;

/**
 * The process-wide binding for the env's mode. A failed build (e.g. live mode with no
 * tokens) is logged and retried on the next call rather than cached.
 */
export function getDataBinding(): Promise<DataBinding> {
  if (!binding) {
    const mode = dataModeFromEnv();
    serverLog('info', 'data_source', { mode });
    const pending = createDataBinding(mode);
    binding = pending;
    pending.catch((e: unknown) => {
      serverLog('error', 'data_source_config_invalid', { mode, error: e });
      if (binding === pending) binding = null;
    });
  }
  return binding;
}
