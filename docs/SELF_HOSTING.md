# Running your own GitReel

GitReel is MIT-licensed and designed to be forked. You can run a copy for yourself, your
team or your community. There are three setups, from simplest to fullest:

| Setup | Secrets needed | Real GitHub data | Good for |
|---|---|---|---|
| [Fixtures demo](#1-fixtures-demo-no-secrets) | none | no (32 synthetic profiles) | trying it out, demos, design work |
| [Any Node.js host](#2-any-nodejs-host) | a GitHub token | yes | a VPS, a container, a home server |
| [Vercel](#3-vercel) | a GitHub token (+ optional App) | yes | the zero-ops path; free on Hobby |

Redis is optional in every setup.

## Requirements

- Node.js **24** LTS (`.nvmrc`).
- pnpm through Corepack: `corepack enable` (the version is pinned in `package.json`).
- For visitors: video export needs a browser that can encode H.264 through WebCodecs
  (current Chrome, Edge and Safari 17+ can). Other browsers still get the interactive
  story and a PNG-card export.

## 1. Fixtures demo (no secrets)

```bash
git clone https://github.com/<you>/gitreel.git
cd gitreel
corepack enable
pnpm install
GITHUB_DATA_MODE=fixtures pnpm dev
```

Open <http://localhost:3000/fixture-polyglot>. Fixtures mode makes **no network calls**
and uses no GitHub quota. Every profile is synthetic and generated from a seed, so no
real person's data is involved.

Some fixture logins worth trying:

| Login | Shows |
|---|---|
| `fixture-polyglot` | seven languages |
| `fixture-heavy` | 3,000+ contributions and a long streak |
| `fixture-weekend` | a weekend-heavy rhythm |
| `fixture-reviewer` | far more reviews than pull requests |
| `fixture-zero` | the low-activity story |
| `fixture-stress` | a very long non-Latin display name and huge numbers |
| `fixture-org`, `fixture-missing` | the "organization" and "not found" states |
| `fixture-ratelimited`, `fixture-timeout` | the rate-limited and timeout states |

The full list is in `fixtures/github/`. Any login without the `fixture-` prefix shows
"not found" in this mode.

For a demo on a server, use a production build instead of `pnpm dev`:

```bash
GITHUB_DATA_MODE=fixtures pnpm build
GITHUB_DATA_MODE=fixtures pnpm start      # PORT=8080 pnpm start to change the port
```

The featured profiles on the landing page are real GitHub logins (`src/config/featured.ts`),
so in fixtures mode their links show "not found". For a demo, replace them with fixture
logins.

## 2. Any Node.js host

GitReel is a standard Next.js app with no Vercel-only APIs. The daily warm-up job is the
only Vercel-specific piece, and it is optional.

### 2.1 Create a GitHub token

GitHub → **Settings** → **Developer settings** → **Personal access tokens** →
**Fine-grained tokens** → **Generate new token**:

- **Repository access:** **Public repositories (read-only)**;
- **Permissions:** none;
- **Expiration:** at most 1 year.

Each token gets 5,000 points per hour, and one uncached lookup costs about 1 point. For
more capacity, add tokens from **other** GitHub accounts (limits are per account), or a
GitHub App (see [DEPLOY.md § 1.2](DEPLOY.md#12-github-app--github_app_client_id-github_app_installation_id-github_app_private_key_base64)).

### 2.2 Configure

Copy `.env.example` to `.env.local` (or set real environment variables in your process
manager) and fill in at least:

```bash
GITHUB_DATA_MODE=live
GITHUB_TOKENS=github_pat_...            # comma-separated for several accounts
NEXT_PUBLIC_SITE_URL=https://your.host  # used for canonical URLs, link previews, captions
```

`NEXT_PUBLIC_SITE_URL` is read at **build** time, so set it before `pnpm build`. Never set
`ENABLE_DEV_ROUTES` on a public server; it exposes developer tools under `/dev/`.

Optional:

| Variable | Default | Purpose |
|---|---|---|
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY_BASE64` | unset | a GitHub App as a second rate-limit bucket |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | unset | shared cache + per-IP limit (see 2.4) |
| `WRAPPED_FRESH_TTL_SECONDS` | `43200` | how long a profile counts as fresh |
| `WRAPPED_HARD_TTL_SECONDS` | `604800` | how long stale data can still be served |
| `NEGATIVE_TTL_SECONDS` | `3600` | how long "not found" is cached |
| `RATE_LIMIT_UNCACHED_PER_MIN` | `20` | uncached lookups per IP per minute (Redis only) |
| `GITHUB_TIMEOUT_MS` | `8000` | timeout per GitHub request |
| `CRON_SECRET` | unset | enables `GET /api/cron/warm` (see 2.5) |
| `DISABLE_OG`, `FEATURED_ONLY`, `NEXT_PUBLIC_ASSET_CDN` | unset | load-shedding switches, see [OPERATIONS.md](OPERATIONS.md#kill-switches) |

Check the credentials with `pnpm github:check` (it prints each source's remaining
points and redacts secrets).

### 2.3 Build and run

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start                  # listens on PORT (default 3000)
```

Put it behind a reverse proxy that terminates **HTTPS**: video export and the share
sheet need a secure context. The proxy should pass `X-Forwarded-For` (used, hashed, for
the per-IP limit) and should not strip the app's `Cache-Control` headers, which are set
for a CDN in front.

In a container, copy the whole repository after `pnpm build`, or use Next.js's
`output: 'standalone'` mode in `next.config.ts`. With standalone output, also copy
`public/` and `.next/static/` next to the server, as the Next.js docs describe.

### 2.4 Redis (optional)

Without Redis each server process keeps its own in-memory cache (1,000 profiles, LRU).
That's fine for a single process. With several processes or serverless instances, add
Redis so they share the cache, de-duplicate concurrent lookups and enforce the per-IP
limit.

GitReel talks to Redis over the **Upstash REST API**, so use an
[Upstash](https://upstash.com) database (the free tier is plenty for a small
deployment) and set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. A plain
`redis://` server is not supported.

Use a separate database (or none) for a fixtures-mode copy. Cache keys don't include
the data mode, so a fixtures copy sharing a live copy's database would cache "not
found" for real logins.

### 2.5 Daily warm-up (optional)

`GET /api/cron/warm` re-fetches the featured profiles so the landing page's cards open
instantly. On Vercel it runs from `vercel.json`. Elsewhere, set `CRON_SECRET` and call it
once a day, e.g. with cron:

```cron
0 6 * * *  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://your.host/api/cron/warm > /dev/null
```

Without `CRON_SECRET` the route refuses every request.

### 2.6 Make it yours

- **Name:** `APP_NAME` in `src/config/app.ts`.
- **Featured profiles:** `src/config/featured.ts`. Pick people who are active this year
  and wouldn't mind being featured.
- **Year:** `TARGET_YEAR` in `src/config/app.ts`. Moving to a new year is a short
  checklist: [NEW_YEAR.md](NEW_YEAR.md).

## 3. Vercel

Follow [DEPLOY.md](DEPLOY.md). It covers the GitHub token and App, Upstash, the
environment variables, the cron job and custom domains. Fork the repository to your
**personal** GitHub account first: Vercel's free Hobby plan can't import
organization-owned repositories. Then see [OPERATIONS.md](OPERATIONS.md) for staying
inside the free allotments.

## Privacy when you host it

GitReel has no accounts, cookies or analytics, and only reads public GitHub data. If you
add anything that changes that (analytics, a third-party CDN such as
`NEXT_PUBLIC_ASSET_CDN=jsdelivr`, error monitoring), update the privacy statement in your
copy's README so visitors know.

The name "GitReel" and the code are yours to change. Please keep the "Not affiliated with
GitHub" notice; GitHub's name and logo are GitHub's trademarks.
