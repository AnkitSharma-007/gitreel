# Contributing to GitReel

Thanks for your interest! This guide is a skeleton and will grow with the project.

## Setup

1. Install Node.js 24 LTS (`nvm use` reads `.nvmrc`).
2. `corepack enable` (pnpm's version is pinned in `package.json`).
3. `pnpm install`, then `cp .env.example .env.local`.
4. `pnpm dev`. Fixtures mode needs no GitHub token.

## Before you open a pull request

- `pnpm verify` must pass (lint, typecheck, unit tests, year-literal check).
- `pnpm build` must succeed.
- Keep changes focused. Add or update tests for behavior you change.

## Ground rules

- **No hardcoded years.** Use `TARGET_YEAR` / `src/config/year.ts`. `pnpm check:years`
  fails on any 2020–2099 literal in `src/` or `app/` outside `src/config/app.ts`.
- **Module boundaries** (enforced by ESLint):
  - `src/core` is pure TypeScript: no React, DOM or Node APIs, and it imports only
    `src/core` and `src/config`.
  - `src/render` imports only `src/core` and `src/config` and must stay worker-safe.
  - `src/server` modules start with `import 'server-only'`.
  - `three` only in `src/render/gpu`, `@lottiefiles/dotlottie-web` only in
    `src/render/lottie`, `mediabunny` only in `src/video`.
- **Determinism:** code in `src/core` and `src/render` must not read the clock or call
  `Math.random()`. Pass `now` / `t` in and use the seeded PRNG.
- **Licenses:** new dependencies must be MIT, ISC, BSD, Apache-2.0 or MPL-2.0, and get
  an entry in `THIRD_PARTY_LICENSES.md`. No analytics or tracking SDKs.
- **No secrets:** never commit tokens or `.env.local`.

## Code style

Prettier (`pnpm format`) and ESLint. TypeScript `strict`, with `noUncheckedIndexedAccess`.
