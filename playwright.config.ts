import { defineConfig, devices } from '@playwright/test';

/**
 * Two server modes:
 * - default (`pnpm test:browser`): `pnpm dev` for the `/dev/*` harness specs (golden
 *   frames, GPU, export, parity);
 * - `PW_SERVER=prod` (`pnpm test:prod`, after `pnpm build`): `pnpm start` on its own
 *   port for the page-load perf and a11y scans, which must measure the production build.
 */
const PROD = process.env.PW_SERVER === 'prod';
const PROD_SPECS = ['perf/**/*.spec.ts', 'a11y/**/*.spec.ts'];
/** Specs that export video: one at a time, since they share the GPU and the encoder. */
const ENCODE_SPECS = ['export/**/*.spec.ts', 'parity/**/*.spec.ts'];
const PORT = Number(process.env.PORT ?? (PROD ? 3100 : 3000));
const baseURL = `http://localhost:${PORT}`;

// Google Chrome (not bundled Chromium) is required for H.264 WebCodecs export.
const chrome = {
  ...devices['Desktop Chrome'],
  channel: 'chrome',
  // GPU-less CI runners: Chrome only offers WebGL2 through SwiftShader when asked to.
  launchOptions: process.env.CI ? { args: ['--enable-unsafe-swiftshader'] } : {},
};

export default defineConfig({
  // Browser harness tests (golden frames, parity, export, perf, a11y). Unit tests run in Vitest.
  testDir: './tests',
  testIgnore: ['unit/**'],
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: PROD
    ? [{ name: 'chrome', use: chrome, testMatch: PROD_SPECS }]
    : [
        {
          name: 'chrome',
          use: chrome,
          testMatch: '**/*.spec.ts',
          testIgnore: ['unit/**', ...PROD_SPECS, ...ENCODE_SPECS],
        },
        { name: 'chrome-encode', use: chrome, testMatch: ENCODE_SPECS, workers: 1 },
      ],
  webServer: {
    command: PROD ? 'pnpm start' : 'pnpm dev',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      GITHUB_DATA_MODE: 'fixtures',
      PORT: String(PORT),
    },
  },
});
