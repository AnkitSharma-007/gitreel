# GitReel

Your year on GitHub, turned into a short, shareable video.

Enter a GitHub username and GitReel builds an animated story of that person's public
year (contribution heatmap, streaks, languages, impact and an archetype), then exports
it as an MP4 entirely in the browser. No accounts, no tracking cookies, no analytics.

> **Status:** early development. This README is a skeleton and grows as features land.

## Tech

- Next.js (App Router), React, TypeScript (strict), Tailwind CSS v4
- One deterministic layered compositor (WebGL2 effects, Canvas 2D type, Lottie) drives
  both the interactive story and the video export
- Client-side encoding with WebCodecs; MP4 muxing with mediabunny

## Requirements

- Node.js 24 LTS (`.nvmrc`)
- pnpm, via Corepack: `corepack enable` (the version is pinned in `package.json`)

## Getting started

```bash
corepack enable
pnpm install
cp .env.example .env.local   # fixtures mode works with zero edits
pnpm dev                     # http://localhost:3000
```

By default the app runs in **fixtures mode** (`GITHUB_DATA_MODE=fixtures`): no network
calls and no GitHub API quota used.

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | Local dev server |
| `pnpm build` / `pnpm start` | Production build / serve it |
| `pnpm lint` | ESLint, including import-boundary rules |
| `pnpm typecheck` | Route type generation + `tsc --noEmit` |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm test:browser` | Browser harness tests (Playwright, Google Chrome channel) |
| `pnpm check:years` | Fails on hardcoded years outside `src/config/app.ts` |
| `pnpm verify` | lint + typecheck + test + check:years (what CI runs, plus `pnpm build`) |

## Configuration

- **Edition year:** `TARGET_YEAR` in `src/config/app.ts` is the only place a year is
  written. Everything else derives from it.
- **Name and site URL:** `APP_NAME` and `getSiteUrl()` in `src/config/app.ts`. Set
  `NEXT_PUBLIC_SITE_URL` once a custom domain exists; otherwise the Vercel production
  URL (or `http://localhost:3000`) is used.
- **Environment variables:** see `.env.example`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Third-party components and fonts are listed in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

GitReel is not affiliated with or endorsed by GitHub.
