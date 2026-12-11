// @ts-check
import { builtinModules } from 'node:module';
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

/*
 * Import boundaries (IMPLEMENTATION_PLAN §4.2).
 *
 * Two rules enforce them:
 *  - `no-restricted-imports`: bans *packages* per directory (react, Node built-ins,
 *    three, dotLottie, mediabunny, …).
 *  - `import/no-restricted-paths`: bans *project folders* per directory. It resolves
 *    the import first, so it catches both `@/server/x` and `../../server/x`.
 *
 * Flat config does not merge rule options: for a given file, the last matching block
 * that sets `no-restricted-imports` wins. Each block below therefore lists its full set.
 */

/** @typedef {{ name?: string, group?: string[], regex?: string, message: string }} Restriction */

const NODE_BUILTINS = [
  ...new Set(builtinModules.filter((m) => !m.startsWith('_')).map((m) => m.replace(/^node:/, ''))),
];
const escapeRe = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** @type {Record<string, Restriction>} */
const R = {
  three: {
    regex: '^three(/.*)?$',
    message: '`three` may only be imported from src/render/gpu/** (plan §4.2).',
  },
  dotlottie: {
    regex: '^@lottiefiles/dotlottie-web(/.*)?$',
    message:
      '`@lottiefiles/dotlottie-web` may only be imported from src/render/lottie/** (plan §4.2).',
  },
  mediabunny: {
    regex: '^mediabunny(/.*)?$',
    message: '`mediabunny` may only be imported from src/video/** (plan §4.2).',
  },
  rejected: {
    regex:
      '^(@remotion/.*|@ffmpeg/.*|ffmpeg\\.wasm|@mediabunny/aac-encoder|html2canvas|dom-to-image.*)$',
    message: 'Rejected dependency (plan §4.3 / AGENTS.md licensing rules).',
  },
  react: {
    regex: '^(react|react-dom|react/.*|react-dom/.*|next|next/.*|motion|motion/.*|framer-motion)$',
    message:
      'React/Next/Motion are not allowed here: this module must stay framework-free (plan §4.2).',
  },
  node: {
    regex: `^(node:.*|(${NODE_BUILTINS.map(escapeRe).join('|')})(/.*)?)$`,
    message:
      'Node APIs are not allowed here: this module must run in the browser and in workers (plan §4.2).',
  },
  serverOnly: {
    regex: '^server-only$',
    message: '`server-only` belongs in src/server/** only.',
  },
};

/** @param {Restriction[]} list */
const restrict = (list) => [
  'error',
  { patterns: list.map(({ regex, message }) => ({ regex, message })) },
];

const EVERYWHERE = [R.three, R.dotlottie, R.mediabunny, R.rejected];
const PURE = [...EVERYWHERE, R.react, R.node, R.serverOnly];
const without = (/** @type {Restriction[]} */ list, /** @type {Restriction} */ drop) =>
  list.filter((r) => r !== drop);

const PROJECT_DIRS = ['server', 'render', 'video', 'components', 'hooks', 'lib'];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'coverage/**',
    'playwright-report/**',
    'test-results/**',
    'next-env.d.ts',
  ]),

  // ── Package boundaries ──────────────────────────────────────────────
  {
    name: 'gitreel/boundaries/everywhere',
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    rules: { 'no-restricted-imports': restrict(EVERYWHERE) },
  },
  {
    name: 'gitreel/boundaries/core',
    files: ['src/core/**'],
    rules: { 'no-restricted-imports': restrict(PURE) },
  },
  {
    name: 'gitreel/boundaries/render',
    files: ['src/render/**'],
    rules: { 'no-restricted-imports': restrict(PURE) },
  },
  {
    name: 'gitreel/boundaries/render-gpu',
    files: ['src/render/gpu/**'],
    rules: { 'no-restricted-imports': restrict(without(PURE, R.three)) },
  },
  {
    name: 'gitreel/boundaries/render-lottie',
    files: ['src/render/lottie/**'],
    rules: { 'no-restricted-imports': restrict(without(PURE, R.dotlottie)) },
  },
  {
    name: 'gitreel/boundaries/video',
    files: ['src/video/**'],
    rules: { 'no-restricted-imports': restrict(without(EVERYWHERE, R.mediabunny)) },
  },

  {
    // P03 throwaway spike: exercises all three libraries together outside src/.
    name: 'gitreel/boundaries/spikes',
    files: ['spikes/**'],
    rules: { 'no-restricted-imports': restrict([R.rejected]) },
  },

  // ── Folder boundaries ───────────────────────────────────────────────
  {
    name: 'gitreel/boundaries/paths',
    files: ['src/**'],
    rules: {
      'import/no-restricted-paths': [
        'error',
        {
          zones: [
            {
              target: './src/core',
              from: [...PROJECT_DIRS.map((d) => `./src/${d}`), './app'],
              message: 'src/core is pure: it may import only src/core and src/config (plan §4.2).',
            },
            {
              target: './src/render',
              from: [
                ...PROJECT_DIRS.filter((d) => d !== 'render').map((d) => `./src/${d}`),
                './app',
              ],
              message: 'src/render may import only src/core and src/config (plan §4.2).',
            },
            {
              target: './src/config',
              from: [...PROJECT_DIRS.map((d) => `./src/${d}`), './app'],
              message: 'src/config may import only src/config and (pure) src/core.',
            },
          ],
        },
      ],
    },
  },

  // ── Determinism (AGENTS.md): no clock or Math.random in core/render ──
  {
    name: 'gitreel/determinism',
    files: ['src/core/**', 'src/render/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Use the seeded PRNG (src/render/prng.ts).',
        },
        { object: 'Date', property: 'now', message: 'Pass `now` in instead of reading the clock.' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'Pass `now` in instead of reading the clock.',
        },
      ],
    },
  },

  // ── General ─────────────────────────────────────────────────────────
  {
    name: 'gitreel/general',
    files: ['**/*.{ts,tsx,mts}'],
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
]);
