/**
 * Performance marks for the story (plan §5.9). `TTFSF` = navigation start → the first
 * compositor frame painted. Mark `startTime`s are relative to `performance.timeOrigin`
 * (navigation start), so a mark's `startTime` *is* the metric.
 *
 * Logged to the console in development only. Every call is a no-op without the
 * Performance API (SSR, old browsers).
 */

export const PERF_MARKS = Object.freeze({
  /** The story component mounted (hydrated). */
  mount: 'gitreel:story-mount',
  /** `detectTier` resolved (worker handshake + GPU benchmark on a first visit). */
  tier: 'gitreel:tier-decided',
  /** Fonts and avatar loaded. */
  assets: 'gitreel:assets-ready',
  /** Tier decided, fonts and avatar loaded, compositor created. */
  ready: 'gitreel:compositor-ready',
  /** The first scene frame was rendered and painted (TTFSF). */
  firstFrame: 'gitreel:ttfsf',
});

export type PerfMark = (typeof PERF_MARKS)[keyof typeof PERF_MARKS];

export interface PerfLike {
  mark(name: string): PerformanceMark | undefined | void;
  getEntriesByName(name: string, type?: string): PerformanceEntryList;
}

function perfApi(): PerfLike | null {
  return typeof performance !== 'undefined' && typeof performance.mark === 'function'
    ? performance
    : null;
}

/** Sets `name` once per page load. Returns its time (ms since navigation start) or null. */
export function markOnce(name: PerfMark, perf: PerfLike | null = perfApi()): number | null {
  if (!perf) return null;
  try {
    const existing = perf.getEntriesByName(name, 'mark')[0];
    if (existing) return existing.startTime;
    perf.mark(name);
    return perf.getEntriesByName(name, 'mark')[0]?.startTime ?? null;
  } catch {
    return null;
  }
}

/** Time of an existing mark, or null. */
export function markTime(name: PerfMark, perf: PerfLike | null = perfApi()): number | null {
  try {
    return perf?.getEntriesByName(name, 'mark')[0]?.startTime ?? null;
  } catch {
    return null;
  }
}

export interface StoryTimings {
  mount: number | null;
  ready: number | null;
  ttfsf: number | null;
}

export function storyTimings(perf: PerfLike | null = perfApi()): StoryTimings {
  return {
    mount: markTime(PERF_MARKS.mount, perf),
    ready: markTime(PERF_MARKS.ready, perf),
    ttfsf: markTime(PERF_MARKS.firstFrame, perf),
  };
}

/** Formats timings for the dev log: `"TTFSF 812 ms (mount 301 ms, ready 655 ms)"`. */
export function formatTimings(t: StoryTimings): string {
  const ms = (v: number | null) => (v === null ? '—' : `${Math.round(v)} ms`);
  return `TTFSF ${ms(t.ttfsf)} (mount ${ms(t.mount)}, ready ${ms(t.ready)})`;
}

/**
 * Marks TTFSF after the next paint (call right after the first `compositor.render`).
 * Development builds log the timings and expose them as `window.__gitreelPerf`.
 */
export function reportFirstFrame(): void {
  if (typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() => {
    if (markTime(PERF_MARKS.firstFrame) !== null) return;
    markOnce(PERF_MARKS.firstFrame);
    if (process.env.NODE_ENV !== 'production') {
      const timings = storyTimings();
      (globalThis as { __gitreelPerf?: StoryTimings }).__gitreelPerf = timings;
      console.info(`[gitreel] ${formatTimings(timings)}`);
    }
  });
}
