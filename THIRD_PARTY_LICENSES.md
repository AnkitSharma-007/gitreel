# Third-party licenses

GitReel's own code is MIT-licensed (see [LICENSE](LICENSE)). It ships or depends on
the third-party components below, each under its own license. Only permissive
licenses are accepted for code (MIT, ISC, BSD, Apache-2.0, and MPL-2.0 for unmodified
files), plus OFL-1.1 for fonts and CC0-1.0 for media assets; every new dependency gets
an entry here.

GitReel contains no third-party artwork, samples, stock media or analytics code. All
music, motion graphics and colour grades are original and generated from code in this
repository (see [Media assets](#media-assets)).

## Fonts

All fonts are self-hosted from `public/fonts/` as static instances (woff2 for the web,
ttf for Open Graph images). They remain under the **SIL Open Font License 1.1**; the
full license text and copyright notices are in [`public/fonts/OFL.txt`](public/fonts/OFL.txt).
The `.ttf` files are the static instances from the Google Fonts family downloads, unmodified.
The `.woff2` files are the same instances subset to Latin + Latin Extended with fontTools
(`pyftsubset`, all layout features kept); the font names are unchanged. The fonts are
not sold by themselves.

| Family | Weights | Files | License | Upstream |
|---|---|---|---|---|
| Bricolage Grotesque | 700, 800 | `BricolageGrotesque-{Bold,ExtraBold}.{woff2,ttf}` | OFL-1.1 | https://github.com/ateliertriay/bricolage |
| Geist (Sans) | 400, 500, 600 | `Geist-{Regular,Medium,SemiBold}.{woff2,ttf}` | OFL-1.1 | https://github.com/vercel/geist-font |
| Geist Mono | 500 | `GeistMono-Medium.{woff2,ttf}` | OFL-1.1 | https://github.com/vercel/geist-font |

## Runtime dependencies

| Package | Use | License |
|---|---|---|
| `next` | framework (App Router, `next/font`, `next/og`) | MIT |
| `react`, `react-dom` | UI | MIT |
| `motion` (with `framer-motion`, `motion-dom`, `motion-utils`) | DOM chrome animation | MIT |
| `zod` | schema validation | MIT |
| `server-only` | server/client boundary guard | MIT |
| `three` | WebGL2 GPU layer and post-processing | MIT |
| `@lottiefiles/dotlottie-web` (bundles the ThorVG-based `dotlottie-player.wasm`, served from our own origin; the optional `NEXT_PUBLIC_ASSET_CDN=jsdelivr` mode loads the same version-pinned, unmodified file from jsDelivr) | Lottie layer | MIT |
| `mediabunny` | MP4 muxing and AAC demuxing (used unmodified; source at https://github.com/Vanilagy/mediabunny) | MPL-2.0 |
| `@upstash/redis` (with `uncrypto`) | server-side cache on Upstash Redis REST (SDK telemetry disabled) | MIT |
| `@upstash/ratelimit` (with `@upstash/core-analytics`) | per-IP limit on uncached lookups (server only; analytics disabled) | MIT |

Packages that Next.js itself bundles or depends on (for example `sharp`/libvips for
self-hosted image optimization) are governed by their own licenses.

`pnpm check:licenses` (run in CI) checks every installed production package against
the accepted licenses above (plus OFL-1.1 and CC0-1.0 for assets) and checks that this
file lists every direct runtime dependency. Two packages of Next.js's own toolchain fall
outside that list and are accepted as exceptions. Neither is part of the app's code
or shipped to browsers:

| Package | License | Why it is present |
|---|---|---|
| `@img/sharp-libvips-*` | LGPL-3.0-or-later | libvips, the native library behind Next's optional `sharp` image optimizer (server only, dynamically linked, unmodified; GitReel doesn't use `next/image`) |
| `caniuse-lite` | CC-BY-4.0 | browser-support data that browserslist reads at build time |

## Build and development tools (not shipped to browsers)

| Package | License |
|---|---|
| `tailwindcss`, `@tailwindcss/postcss` (generated CSS includes Tailwind's preflight, MIT) | MIT |
| `typescript` | Apache-2.0 |
| `eslint`, `@eslint/js`, `eslint-config-next`, `typescript-eslint` | MIT |
| `vitest` | MIT |
| `@vitest/coverage-v8` | MIT |
| `@playwright/test` | Apache-2.0 |
| `prettier` | MIT |
| `tsx` | MIT |
| `@types/node`, `@types/react`, `@types/react-dom`, `@types/three` | MIT |

## Media assets

| File | Origin | License |
|---|---|---|
| `public/audio/music-28s.m4a`, `public/audio/music-16s.m4a` | Original soundtrack composed as code by `scripts/music/compose.ts` (no samples), encoded with a local `ffmpeg` (dev tool, not distributed). See `public/audio/LICENSE.txt` | CC0-1.0 |
| `public/lottie/*.json` (10 archetype badges × Clean/Roast, 4 icons, 3 finale stickers × Clean/Roast) + `manifest.json` | Original motion graphics generated as code by `scripts/lottie/` (no third-party artwork, raster images or fonts). See `public/lottie/LICENSE.txt` | CC0-1.0 |
| `public/textures/lut-clean.png`, `public/textures/lut-roast.png` | Original colour-grade LUTs generated as code by `scripts/gen-luts.ts` from `src/render/gpu/lut-grade.ts`. See `public/textures/LICENSE.txt` | CC0-1.0 |
| `design/style-board.html` | Generated design reference (`pnpm lottie:build`). Embeds the CC0 Lottie files above, the OFL-1.1 fonts from `public/fonts/` and an unmodified copy of `@lottiefiles/dotlottie-web` (JS + WASM, MIT; only its trailing `export` statement is rewritten so the page runs from `file://`) | CC0-1.0 (page); embedded components keep their own licenses |
| `app/icon.svg`, `app/favicon.ico`, `app/apple-icon.png` | Original app icons generated by `scripts/gen-icons.ts` from the brand colour tokens, rasterized with a local `rsvg-convert` (librsvg; dev tool, not distributed) | MIT (part of GitReel) |
| `design/frames/*.png` | Scene stills rendered by GitReel itself (`pnpm scenes:frames`) from a synthetic fixture, with the fonts above | MIT (part of GitReel) |
| `design/music/cue-sheet.md` | Generated cue sheet for the soundtrack (`pnpm music:cues`) | CC0-1.0, like the soundtrack |

## Data

| Item | Origin | License / terms |
|---|---|---|
| `fixtures/github/*.json` | Synthetic GitHub GraphQL responses generated by `scripts/gen-fixtures.ts` from a seeded PRNG. Every login, name and repository is invented; no real person's data | MIT (part of GitReel) |
| Language colours in `scripts/gen-fixtures.ts` | Copied from GitHub Linguist's `languages.yml` (https://github.com/github-linguist/linguist) | MIT |
| Profile data shown at run time | Public data from the GitHub GraphQL API, fetched on request and cached for a limited time. It belongs to the respective users and is used under GitHub's Terms of Service; GitReel claims no rights in it | GitHub Terms of Service |

GitReel is not affiliated with or endorsed by GitHub, Inc. "GitHub" is a trademark of
GitHub, Inc.
