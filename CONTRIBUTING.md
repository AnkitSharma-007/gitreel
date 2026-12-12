# Contributing to GitReel

Thanks for helping! Bug reports, fixes, new copy and new fixtures are all welcome.
For anything bigger (a new scene, a new archetype, a change to the data GitReel
computes), please **open an issue first** so we can agree on the shape before you write
the code.

## Setup

1. Install Node.js 24 LTS (`nvm use` reads `.nvmrc`).
2. `corepack enable` (pnpm's version is pinned in `package.json`).
3. `pnpm install`, then `cp .env.example .env.local`.
4. `pnpm dev`, then open <http://localhost:3000/fixture-polyglot>.

Development runs in **fixtures mode**: synthetic profiles, no network, no GitHub token.
You never need real credentials to contribute. Please don't add tests or scripts that
call the live GitHub API.

## Before you open a pull request

- `pnpm verify` passes: lint, typecheck, unit tests and the year-literal check. CI runs
  the same thing plus `pnpm build` and `pnpm check:licenses`.
- `pnpm build` succeeds.
- Keep the change focused, and add or update tests for behaviour you change. Tests are
  deliberately lean: test what the change promises, not every internal detail.
- If you changed anything visual, look at it on `/dev/scenes` (any scene, any time,
  any fixture, both tones, all quality tiers), and say in the PR which tiers you
  checked.
- Never commit secrets or `.env.local`.

## Ground rules

### Module boundaries (ESLint-enforced)

| Folder | May import | Notes |
|---|---|---|
| `src/core` | `src/core`, `src/config` | Pure TypeScript: no React, DOM or Node APIs. Stats, copy and validation live here |
| `src/render` | `src/core`, `src/config` | Must run in a Web Worker: no DOM-only APIs, no React |
| `src/config` | `src/config`, `src/core` | Pure, like `src/core` |
| `src/video` | `src/core`, `src/config`, `src/render`, `src/lib` | Encoding and muxing; runs in the export worker |
| `src/server` | anything server-side | Every module starts with `import 'server-only'` |
| `src/components`, `app/` | anything | UI and routes |

Three libraries are confined to one folder each: `three` to `src/render/gpu`,
`@lottiefiles/dotlottie-web` to `src/render/lottie`, and `mediabunny` to `src/video`.

### Determinism

The story and the exported video are drawn by the same code from the same inputs, and
must produce the same frames. So code in `src/core` and `src/render` must **not** read
the clock (`Date.now()`, `new Date()`, `performance.now()`) or call `Math.random()`. Take
`now` or `t` as a parameter, and use the seeded PRNG (`src/render/prng.ts`) for
randomness.

### No hardcoded years

The edition year is `TARGET_YEAR` in `src/config/app.ts`; every other date comes from
`src/config/year.ts`. `pnpm check:years` fails on any year between 2020 and 2099 written
anywhere else in `src/` or `app/`, including in strings and comments.

### Dependencies

- Only MIT, ISC, BSD, Apache-2.0 or MPL-2.0 (used unmodified) licenses.
- Add every new dependency with `pnpm add`, and add it to `THIRD_PARTY_LICENSES.md`;
  `pnpm check:licenses` checks both.
- No analytics, tracking or telemetry SDKs, ever. No third-party requests from the
  browser by default.

## Stable interfaces

A few files define the contracts the rest of the code is built on. Changing one ripples
through many modules, and some changes invalidate cached data, so **open an issue before
changing any of them**, and in the PR list every module you had to adapt.

| File | What it defines |
|---|---|
| `src/config/app.ts`, `src/config/year.ts` | the edition year, app name, site URL, year/date helpers |
| `src/core/types.ts`, `src/core/schema.ts` | `WrappedStats`, the computed result, and its Zod schema |
| `src/core/raw.ts` | the shape of the GitHub GraphQL response |
| `src/core/errors.ts` | error codes and their HTTP statuses |
| `src/core/copy/types.ts` | copy slots per scene and their length budgets |
| `src/server/contracts.ts` | data source, token provider and cache interfaces |
| `src/render/timeline.ts` | scene order, durations, the beat grid and music cue points |
| `src/render/types.ts` | the compositor, scene module and layout interfaces |
| `src/video/types.ts` | export job, progress, result and capability types |

If you change the **shape** of `WrappedStats`, bump `SCHEMA_VERSION` in
`src/core/types.ts` and the literal in `src/core/schema.ts`. Cached entries with the old
version are then treated as misses and recomputed, instead of breaking.

Adding fields that are optional, or adding new code that consumes these types, is
fine without an issue.

## How to…

### Add a fixture

Fixtures are synthetic GitHub responses, generated from a seed, with no real person's
data.

1. Add a persona to `PERSONAS` in `scripts/gen-fixtures.ts`. Its login must start with
   `fixture-`. The `Persona` type documents every knob (activity pattern, specific days,
   review/PR mix, repositories and languages, private contributions, account age).
2. `pnpm fixtures:gen`. Output is deterministic: existing files must not change. If
   they do, you've changed the generator, not just added a persona.
3. `pnpm test`. The fixture tests pick up every file in `fixtures/github/` and check it
   parses and computes.
4. `pnpm calibrate` to see which archetype it gets, and check that the distribution
   still ends with `calibrate OK`.
5. Open `/fixture-<name>` in `pnpm dev`.

Captured real profiles (`pnpm fixtures:capture`) are anonymized, but a contribution
calendar is still a fingerprint. Only commit one with that person's consent.

### Add a copy variant

All text the story, video and share caption show lives in `src/core/copy/`:

- `clean.ts` and `roast.ts` hold the scene copy for each tone. Commentary slots have
  several variants, picked deterministically per user and branched on the data (the
  `branch` helpers in `clean.ts`), so both tones talk about the same thing;
- `archetypes.ts` holds archetype names, taglines and "why this badge";
- `ui.ts` holds interface strings; `caption.ts` the share caption.

To add a variant, add it next to its siblings in the same branch. Keep it within the
slot's length budget (`SLOT_BUDGETS` in `src/core/copy/types.ts`): the copy tests render
every variant against the fixtures and fail if one overflows or breaks a guardrail.
`pnpm copy:preview` prints every variant for a few fixtures so you can read them side by
side. Roast should tease the *year*, never the person: no jokes about identity,
employers, other people, or someone being "bad at coding".

### Change or redesign a scene

Each scene is a `SceneModule` (`src/render/types.ts`) in `src/render/scenes/`:

- `layout()` computes positions once per frame size;
- `draw2d()` draws type and 2D graphics at local time `tLocal`;
- `draw2dBackground()` is the full-frame fallback for devices without the GPU layer;
- optional `gpu` and `lottie` hooks drive the WebGL and Lottie layers.

Work on `/dev/scenes`: pick the scene, a fixture, the tone and the tier, and scrub. Check
both 9:16 and 16:9, both tones, the Lite tier, and `fixture-stress` (long names, huge
numbers). Then run `pnpm scenes:frames` to refresh `design/frames/` if the scene's look
changed.

Every scene must look finished on every tier, and must stay deterministic.

### Add a new scene

Adding (or removing, or retiming) a scene changes the timeline in
`src/render/timeline.ts`. That moves the music's cue points, the copy slots and the total
video length, so **open an issue first**. The work then touches:

1. `src/render/timeline.ts`: the scene id, its duration and its cues;
2. `src/render/scenes/`: the new `SceneModule`, registered in `index.ts`;
3. `src/core/copy/types.ts` and the copy files: its copy slots, budgets and variants;
4. `scripts/music/`: the arrangement, so the soundtrack hits the new cue points
   (`pnpm music:compose`, `pnpm music:encode`, `pnpm music:check`).

### Add an archetype

Archetypes are part of `WrappedStats`, so open an issue first. The pieces:

1. `src/core/types.ts`: add the id to `ARCHETYPE_IDS` (stable interface, see above);
2. `src/config/archetypes.ts`: its threshold and its place in `ARCHETYPE_PRIORITY`
   (ties go to the earlier entry);
3. `src/core/compute/archetype.ts`: its score (normalized so the threshold is 1.0);
4. `src/core/copy/archetypes.ts`: its name, tagline and "why this badge", both tones;
5. `scripts/lottie/badges.ts`: its badge emblem, Clean and Roast. `pnpm lottie:build`
   regenerates and audits `public/lottie/` and the style board
   (`design/style-board.html`); open the board and check the new badge reads as
   distinct from the other nine;
6. `pnpm calibrate`: no archetype above 35% of fixtures, every archetype reachable. Add a
   fixture that reaches the new one.

## Code style

Prettier (`pnpm format`) and ESLint. TypeScript `strict`, with `noUncheckedIndexedAccess`.
Comments explain *why*, not what.

## License

By contributing, you agree that your contributions are licensed under the project's
[MIT License](LICENSE). Generated assets (music, Lottie, LUTs) are CC0-1.0.
