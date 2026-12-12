/**
 * Story-path performance budgets (plan §5.9, P17), on the production build
 * (`pnpm build && pnpm test:prod`):
 * - TTFSF (navigation → first compositor frame painted, `gitreel:ttfsf`) for a cached
 *   profile, on a first visit (cold browser cache), at Chrome DevTools "Fast 4G" + 4× CPU,
 *   390×844 @2×: median of 3 < 2.0 s;
 * - story-route JS: the JS loaded before the first frame that the landing page doesn't
 *   load too (the shared framework baseline), excluding three.js: < 120 kB gzip.
 * A page-load measurement, not a user flow (plan §7.3).
 *
 * `PERF_TTFSF_BUDGET_MS` overrides the TTFSF budget on machines that aren't comparable
 * to the reference (CI runners have no GPU and slower cores).
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

const STORY = '/fixture-polyglot';
const RUNS = 3;
const TTFSF_BUDGET_MS = Number(process.env.PERF_TTFSF_BUDGET_MS ?? 2000);
const ROUTE_JS_BUDGET = 120 * 1024;
/** Chrome DevTools "Fast 4G": 9 Mbps down, 1.5 Mbps up (× 0.9 overhead), 165 ms RTT. */
const FAST_4G = {
  offline: false,
  latency: 165,
  downloadThroughput: (9 * 1024 * 1024 * 0.9) / 8,
  uploadThroughput: (1.5 * 1024 * 1024 * 0.9) / 8,
};

interface Script {
  url: string;
  bytes: number;
}

async function openThrottled(browser: Browser, path: string): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', FAST_4G);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(path);
  return page;
}

async function ttfsf(page: Page): Promise<number> {
  const h = await page.waitForFunction(
    () => performance.getEntriesByName('gitreel:ttfsf')[0]?.startTime ?? null,
    null,
    { timeout: 60_000 },
  );
  return (await h.jsonValue()) as number;
}

/** `/_next/static` JS loaded before `until` ms, with its gzip transfer size. */
async function scripts(page: Page, until = Infinity): Promise<Script[]> {
  return page.evaluate(
    (end) =>
      performance
        .getEntriesByType('resource')
        .filter((r) => /\/_next\/static\/.+\.js(\?|$)/.test(r.name) && r.startTime <= end)
        .map((r) => ({ url: r.name, bytes: (r as PerformanceResourceTiming).encodedBodySize })),
    until,
  );
}

/** three.js chunks (`three.core` and `three.module`) carry `THREE.<Class>` strings. */
async function isThree(page: Page, url: string): Promise<boolean> {
  return page.evaluate(async (u) => /THREE\.[A-Z]/.test(await (await fetch(u)).text()), url);
}

const kb = (b: number) => `${(b / 1024).toFixed(1)} kB`;

test('story path: TTFSF (cached profile, first visit, Fast 4G + 4× CPU) and route JS budget', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  // Warm the server side (ISR page + avatar), so the profile counts as cached.
  const warm = await browser.newPage();
  await warm.goto(STORY);
  await ttfsf(warm);
  await warm.context().close();

  const landing = await openThrottled(browser, '/');
  await landing.waitForLoadState('load');
  const baseline = new Set((await scripts(landing)).map((s) => new URL(s.url).pathname));
  await landing.context().close();

  const times: number[] = [];
  let routeJs = 0;
  for (let i = 0; i < RUNS; i++) {
    const page = await openThrottled(browser, STORY);
    const t = await ttfsf(page);
    times.push(t);
    if (i === 0) {
      const loaded = await scripts(page, t);
      for (const s of loaded) {
        if (baseline.has(new URL(s.url).pathname) || (await isThree(page, s.url))) continue;
        routeJs += s.bytes;
      }
      const all = loaded.reduce((a, s) => a + s.bytes, 0);
      console.log(
        `JS before first frame: ${kb(all)}; story route (no framework, no three.js): ${kb(routeJs)}`,
      );
    }
    await page.context().close();
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)]!;
  console.log(
    `TTFSF: ${times.map((t) => `${Math.round(t)} ms`).join(', ')}; median ${Math.round(median)} ms`,
  );
  expect(routeJs, `story-route JS ${kb(routeJs)}`).toBeLessThan(ROUTE_JS_BUDGET);
  expect(median, `TTFSF median ${Math.round(median)} ms`).toBeLessThan(TTFSF_BUDGET_MS);
});
