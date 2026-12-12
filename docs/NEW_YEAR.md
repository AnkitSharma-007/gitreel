# New year rollover

GitReel shows one year at a time, and the year is a single constant: `TARGET_YEAR` in
`src/config/app.ts`. Everything else (date ranges, labels, cache keys, export file
names) derives from it, and `pnpm check:years` fails the build if a year is written
anywhere else in `src/` or `app/`.

Moving to a new year takes about an hour. Below, `Y` is the new year (e.g. 2027).

## When

Do it **in early December or January**:

- Until Dec 31 of the old year, the live site keeps showing "{old year} so far". From
  Jan 1 it shows the complete old year. Nothing needs to happen on New Year's Eve.
- If you bump `TARGET_YEAR` to `Y` **before Jan 1 of Y**, the landing page shows "Your Y
  Wrapped opens Jan 1" and the lookup is disabled until then. So you can merge the
  rollover in December and it switches on by itself; it's just that nobody can look up
  the old year in the meantime.
- The more natural moment is **after the old year has had its run**, e.g. mid-January,
  so people can still make their complete old-year video for a couple of weeks.

## Checklist

### 1. Bump the year

- [ ] In `src/config/app.ts`, change `export const TARGET_YEAR = <old>;` to `Y`.

### 2. Featured profiles

- [ ] Update `src/config/featured.ts` with 3–4 people who are active in `Y` and wouldn't
      mind being featured. Keep the blurbs short (they're card subtitles).

### 3. Fixtures and tests

Fixture files are synthetic GitHub responses for a specific year, so they must be
regenerated:

- [ ] `pnpm fixtures:gen --year Y`. This rewrites the 32 files in `fixtures/github/`.
      Output is deterministic (seeded), so re-running gives identical files.
- [ ] `pnpm test`. Date math, including leap years, is covered by the existing tests.

If you skip this step, `pnpm test` fails with "Fixture … was generated for <old>, not
Y. Run `pnpm fixtures:gen --year Y`."

### 4. Archetype calibration

- [ ] `pnpm calibrate`. It prints the archetype distribution over the fixtures and must
      end with `calibrate OK`: no archetype above 35%, and every archetype reachable.
- [ ] If it fails, adjust the thresholds in `src/config/archetypes.ts` and re-run.

### 5. Optional refresh

None of this is required, but a new year is a good moment for it:

- [ ] New music: audition other seeds with
      `node scripts/music/compose.ts --variant 35 --seed <n>` (WAVs land in
      `design/music/preview/`). To ship one, set `RELEASE_SEED` in
      `scripts/music/compose.ts` (or change the patterns), then run `pnpm music:compose`,
      `pnpm music:encode` (needs `ffmpeg`), `pnpm music:check` and `pnpm music:cues`.
      The track is cut to the scene timing, so keep the arrangement's cue points.
- [ ] New accents in the palette, or new copy variants in `src/core/copy/`.
- [ ] Regenerate the design stills with `pnpm scenes:frames`.

### 6. Verify

- [ ] `pnpm verify` passes (lint, typecheck, unit tests, `check:years`).
- [ ] `pnpm build` passes.
- [ ] `GITHUB_DATA_MODE=fixtures pnpm dev`, then check:
  - before Jan 1 of `Y`: the landing page says "Your Y Wrapped opens Jan 1" and has no
    lookup box;
  - from Jan 1 of `Y`: `/fixture-polyglot` plays and says "Y so far", and an exported
    video's file name contains `Y`.

### 7. Ship

- [ ] Commit (`TARGET_YEAR`, `featured.ts`, `fixtures/github/`, any threshold changes)
      and push to `main`.
- [ ] Vercel deploys automatically. **No cache flush is needed**: cache keys contain
      the year, so `Y` starts with an empty keyspace and the old year's entries expire
      on their own (within 30 days at most).
- [ ] After the deploy: **Settings → Cron Jobs → Run** on `/api/cron/warm` to warm the
      new featured profiles, then open one from the landing page.
- [ ] Re-check the link preview for one profile (e.g. paste its URL into a Slack DM to
      yourself, or LinkedIn's Post Inspector).

## Dry-run record

The rollover was rehearsed on 2026-12-12 with `TARGET_YEAR` set to 2027 and never
committed:

| Step | Result |
|---|---|
| Bump only, `pnpm verify` | 14 of 249 tests fail, all with "Fixture … was generated for 2026, not 2027" (step 3 not yet done) |
| `pnpm fixtures:gen --year 2027` | 32 fixtures written |
| `pnpm verify` | pass: 249/249 tests, `check:years OK` |
| `pnpm calibrate` | `calibrate OK`, max share 30.0% (`steady-shipper`) |
| `pnpm build` | pass |
| `pnpm dev`, landing page | "Your 2027 Wrapped opens Jan 1", no lookup box, no featured cards, no errors |
| Revert (`git checkout -- src/config/app.ts fixtures/github`) | working tree clean |

No other file needed changing.
