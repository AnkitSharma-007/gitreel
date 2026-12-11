import { TARGET_YEAR } from '@/config/app';
import type { RawWrappedResponse } from '@/core/raw';
import { MemoryStore } from '@/server/cache/memory';
import type { FetchRawOptions, TokenProvider, WrappedDataSource } from '@/server/contracts';
import { FIXTURE_TOKENS } from '@/server/data-source';
import { FixtureSource } from '@/server/github/fixture-source';
import type { Logger, LogLevel } from '@/server/log';
import {
  WrappedService,
  type Schedule,
  type WrappedServiceOptions,
} from '@/server/wrapped-service';

export const YEAR = TARGET_YEAR;
/** Mid-year "now" for an in-progress edition. */
export const MID_YEAR = new Date(Date.UTC(YEAR, 5, 15, 12));
export const HOUR_MS = 3_600_000;

export const instantSleep = () => Promise.resolve();

export function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Wraps a `FixtureSource` and counts calls. `gate`, when set, holds every call until
 * it resolves, so tests can pile up concurrent requests before the first one lands.
 */
export class CountingSource implements WrappedDataSource {
  readonly kind = 'fixtures' as const;
  calls = 0;
  readonly logins: string[] = [];
  gate: Promise<void> | null = null;
  private readonly inner = new FixtureSource({ sleep: instantSleep });

  async fetchRaw(
    login: string,
    year: number,
    tokens: TokenProvider,
    options?: FetchRawOptions,
  ): Promise<RawWrappedResponse> {
    this.calls += 1;
    this.logins.push(login);
    if (this.gate) await this.gate;
    return this.inner.fetchRaw(login, year, tokens, options);
  }
}

export interface LogLine {
  level: LogLevel;
  event: string;
  fields: Record<string, unknown>;
}

export function captureLogger(): { log: Logger; lines: LogLine[] } {
  const lines: LogLine[] = [];
  return { log: (level, event, fields = {}) => lines.push({ level, event, fields }), lines };
}

/** A `schedule` that queues tasks; `run()` drains them (like `after()` post-response). */
export function manualSchedule(): {
  schedule: Schedule;
  tasks: (() => Promise<void>)[];
  run: () => Promise<void>;
} {
  const tasks: (() => Promise<void>)[] = [];
  return {
    schedule: (task) => tasks.push(task),
    tasks,
    run: async () => {
      while (tasks.length) await tasks.shift()!();
    },
  };
}

export interface Harness {
  service: WrappedService;
  source: CountingSource;
  store: MemoryStore;
  scheduled: ReturnType<typeof manualSchedule>;
  logs: LogLine[];
}

export function makeService(
  overrides: Partial<WrappedServiceOptions> & { source?: CountingSource; store?: MemoryStore } = {},
): Harness {
  const source = overrides.source ?? new CountingSource();
  const store = overrides.store ?? new MemoryStore();
  const scheduled = manualSchedule();
  const { log, lines } = captureLogger();
  const service = new WrappedService({
    store,
    data: { source, tokens: FIXTURE_TOKENS },
    schedule: scheduled.schedule,
    log,
    flight: { pollIntervalMs: 2, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
    ...overrides,
  });
  return { service, source, store, scheduled, logs: lines };
}
