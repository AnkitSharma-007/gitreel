# GitReel

**Your year on GitHub, as a short, shareable video.**

Type a GitHub username and GitReel turns that person's public year into a 28-second
animated story: contribution heatmap, streaks, languages, impact and a developer
archetype, scored to an original soundtrack. Then export it as an MP4 for Stories, Reels,
Shorts or a post, rendered and encoded **entirely in your browser**.

No accounts. No cookies. No analytics. Open source (MIT).

<p align="center">
  <img src="design/frames/01-opener-9x16-clean.png" width="23%" alt="Opener scene: the year title and the profile's handle" />
  <img src="design/frames/02-heatwave-9x16-clean.png" width="23%" alt="Heatwave scene: the contribution calendar rising as a skyline" />
  <img src="design/frames/06-archetype-9x16-clean.png" width="23%" alt="Archetype scene: the developer archetype badge" />
  <img src="design/frames/07-finale-9x16-clean.png" width="23%" alt="Finale scene: the summary card with stickers" />
</p>

<p align="center"><sub>Stills from the 9:16 video (Clean tone). All 32 stills, both tones and both aspect ratios, are in <a href="design/frames/"><code>design/frames/</code></a>.</sub></p>

## Features

- **Seven scenes plus a quiet-year story.** Opener, Heatwave (your calendar as a
  skyline), Streak, Stack (languages), Impact (pull requests, reviews, stars),
  Archetype and Finale. Profiles with very little public activity get a kind,
  dedicated story instead of empty charts.
- **Ten archetypes**, from Streak Machine to Weekend Warrior to Polyglot, chosen by
  transparent, deterministic rules. The story tells you why you got yours.
- **Two tones.** *Clean* celebrates; *Roast* teases. Switch any time. Link previews
  always use Clean.
- **Real video export.** MP4 (H.264 + AAC) in 9:16 or 16:9, made on your device with
  WebCodecs. Share it straight from the browser's share sheet, or download it with a
  ready-made caption. Browsers without video encoding get a set of PNG cards instead.
- **The story is the video.** One deterministic compositor draws both, so the export
  matches what you watched frame for frame.
- **Looks good on modest hardware.** WebGL2 effects, Canvas type and Lottie motion
  graphics, with an automatic lighter look on devices that can't run the GPU layer.
- **Original music and art.** The soundtrack, motion graphics and colour grades are
  all generated from code in this repository and released as CC0.
- **Link previews.** Every profile gets its own 1200×630 card.
- **Accessible.** Keyboard controls, a screen-reader text version of every scene, and
  reduced-motion support.

## How it works

```
 Browser                                               Server (Next.js on Node.js)
 ───────                                               ───────────────────────────
 /<login> ──────── HTML with the stats inlined ◄────── profile page (cached 12 h)
    │                                                        │
    ▼                                                        ▼
 Story player                                          WrappedService
    │  clock t                                           cache (Redis or memory)
    ▼                                                    hit → return
 compositor.render(t)  ◄── same code ──┐                 miss → one fetch per login
    GPU effects (three.js)              │                        │
    + Canvas 2D type                    │                        ▼
    + Lottie (dotLottie)                │                  GitHub GraphQL API
    → GPU post pass                     │                  (public data, token pool)
                                        │                        │
 "Get video" → export worker ───────────┘                        ▼
    frames → WebCodecs H.264                             computeWrappedStats()
    + AAC soundtrack → MP4 (mediabunny)                  (pure, deterministic)
    → share sheet / download
```

- The server fetches **one GraphQL query** per profile, computes the stats with pure
  TypeScript and caches the result. Popular profiles are served from the CDN and the
  cache, so they cost almost nothing.
- The browser does all rendering and encoding. No video is ever uploaded or stored.
- The year is one constant (`TARGET_YEAR` in `src/config/app.ts`), so each new year is a
  short checklist ([docs/NEW_YEAR.md](docs/NEW_YEAR.md)).

**Stack:** Next.js (App Router) · React · TypeScript (strict) · Tailwind CSS v4 ·
three.js · dotLottie · mediabunny · Zod · Upstash Redis (optional) · Vitest.

## Run it locally

Requirements: **Node.js 24 LTS** (`.nvmrc`) and **pnpm** through Corepack.

```bash
corepack enable
pnpm install
cp .env.example .env.local   # fixtures mode works with zero edits
pnpm dev
```

Open <http://localhost:3000/fixture-polyglot>.

By default the app runs in **fixtures mode** (`GITHUB_DATA_MODE=fixtures`): it uses 32
synthetic, seed-generated profiles, makes **no network calls**, needs **no secrets** and
uses no GitHub quota. Try `fixture-heavy`, `fixture-weekend`, `fixture-zero` or
`fixture-stress`; the full list is in `fixtures/github/`.

For live data, add a fine-grained GitHub token (public repositories, read-only, no
permissions) to `.env.local` as `GITHUB_TOKENS` and set `GITHUB_DATA_MODE=live`. See
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

Video export and the share sheet need a secure context. `localhost` counts; to test on a
phone over the LAN, use `pnpm dev --experimental-https`.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Local dev server (fixtures mode by default) |
| `pnpm build` / `pnpm start` | Production build / serve it |
| `pnpm verify` | lint + typecheck + unit tests + year-literal check (what CI runs, plus `pnpm build` and the license check) |
| `pnpm lint` | ESLint, including the import-boundary rules |
| `pnpm typecheck` | Route type generation + `tsc --noEmit` |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm check:years` | Fails on a hardcoded year anywhere in `src/` or `app/` outside `src/config/app.ts` |
| `pnpm check:licenses` | Checks every production dependency's license |
| `pnpm fixtures:gen [--year Y]` | Regenerates the synthetic fixtures (deterministic) |
| `pnpm calibrate` | Prints the archetype distribution over the fixtures |
| `pnpm copy:preview` | Prints every copy variant for sample fixtures, both tones |
| `pnpm github:check [login]` | Checks your GitHub credentials and remaining rate limit (live) |
| `pnpm verify:mp4 <file>` | Inspects an exported MP4 |
| `pnpm scenes:frames` | Re-renders the stills in `design/frames/` |
| `pnpm lottie:build` | Regenerates the Lottie assets and the style board |
| `pnpm music:compose` / `pnpm music:encode` | Re-renders the soundtrack (encoding needs `ffmpeg`) |

With `pnpm dev`, two developer pages are available: `/dev/scenes` (scrub any scene at
any time, for any fixture, tone and tier) and `/dev/export` (run an export and inspect
the device's capabilities). They are disabled in production builds.

## Deploy your own

- **Vercel (free Hobby plan):** [docs/DEPLOY.md](docs/DEPLOY.md), step by step.
- **Any Node.js host, or a no-secrets demo:** [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).
- **Running it:** usage checks, kill switches and key rotation in
  [docs/OPERATIONS.md](docs/OPERATIONS.md).
- **New year:** [docs/NEW_YEAR.md](docs/NEW_YEAR.md).

## Privacy

- **No accounts, no sign-in, no cookies, no analytics, no tracking pixels and no
  third-party scripts.**
- GitReel reads **public** GitHub data only: the public contribution calendar, public
  repositories, and pull-request and review counts. It never asks for access to your
  account. Private contributions appear only as the single count GitHub already shows
  on your public profile, if you enabled that.
- The server caches the **computed stats** for a profile (not raw API responses) for up
  to 7 days while the year is in progress, and up to 30 days once it is complete.
- Your browser fetches avatars through GitReel's own domain, so viewing a story makes no
  request to GitHub or any other third party from your browser.
- Videos are rendered and encoded **on your device** and never uploaded. Sharing goes
  through your device's own share sheet.
- To stop one client from exhausting the GitHub quota, uncached lookups are rate-limited
  per IP address. The IP is hashed before it's used and is never logged or stored in
  readable form. Server logs contain no IP addresses or user agents.
- Your browser stores three small preferences, never sent anywhere: music on/off
  (`localStorage`), the detected graphics tier and whether you dismissed the in-app
  browser hint (`sessionStorage`).
- The hosting provider (Vercel) keeps its own standard request logs.

## Contributing

Bug reports, fixes and new copy are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Third-party components, fonts and assets are listed in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). The soundtrack, Lottie animations and
colour LUTs are original works released under CC0-1.0.

**GitReel is not affiliated with, endorsed by or sponsored by GitHub, Inc.** "GitHub" is
a trademark of GitHub, Inc., used here only to describe the data source.
