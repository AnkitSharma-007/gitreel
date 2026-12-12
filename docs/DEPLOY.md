# Deploying GitReel to Vercel (Hobby)

This guide takes a fresh Vercel account to a production deploy with live GitHub data.
It takes about 30 minutes. Everything here fits Vercel's free **Hobby** plan and
Upstash's free Redis tier.

Hobby is for personal, non-commercial projects, and it can only import repositories
owned by your **personal** GitHub account (not an organization). GitReel is designed
around those limits; see [OPERATIONS.md](OPERATIONS.md) for staying inside them.

Dashboard labels change from time to time. If a button has moved, search the Vercel
docs for the setting named here.

---

## 0. Before you start

You need:

- the GitReel repository on your personal GitHub account (a fork is fine);
- a Vercel account signed in with that GitHub account;
- **GitHub credentials for live data** (two independent rate-limit buckets of 5,000
  points per hour each):
  1. a **fine-grained personal access token**, and
  2. a **GitHub App** installed on your account.

  Both are created in [step 1](#1-create-the-github-credentials). Have them ready before
  you create the Vercel project.
- `openssl` (preinstalled on macOS and most Linux distributions) to generate a secret.

---

## 1. Create the GitHub credentials

### 1.1 Fine-grained personal access token → `GITHUB_TOKENS`

1. GitHub → your avatar → **Settings** → **Developer settings** → **Personal access
   tokens** → **Fine-grained tokens** → **Generate new token**.
2. **Token name:** e.g. `gitreel-prod`. **Resource owner:** you.
   **Expiration:** at most 1 year. Put a reminder in your calendar a week before it
   expires (rotation steps: [OPERATIONS.md § Key rotation](OPERATIONS.md#key-rotation)).
3. **Repository access:** **Public repositories (read-only)**.
4. **Permissions:** leave everything at **No access**.
5. **Generate token** and copy it. You will paste it into Vercel in step 4.

Never use a classic token or one with private-repository access. GitReel only reads
public data and the token should not be able to do more.

You can list several tokens, comma-separated, but only tokens from **different GitHub
accounts** add capacity: rate limits are per account, so two tokens from one account
share one bucket.

### 1.2 GitHub App → `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY_BASE64`

The App gives you a second, independent bucket. It needs no permissions, no webhook and
no OAuth.

1. GitHub → **Settings** → **Developer settings** → **GitHub Apps** → **New GitHub App**.
2. Fill in:
   - **GitHub App name:** something unique, e.g. `gitreel-data-<you>`.
   - **Homepage URL:** your repository URL.
   - **Callback URL:** empty. Leave **Request user authorization (OAuth) during
     installation** and **Enable Device Flow** unchecked, and **Setup URL** empty.
   - **Webhook → Active:** uncheck it.
   - **Permissions:** leave everything at **No access**. (If GitHub insists on one,
     **Repository → Metadata: Read-only** is harmless.)
   - **Where can this GitHub App be installed?** **Only on this account**.
3. **Create GitHub App**.
4. On the app's **General** page, copy the **Client ID** (starts with `Iv`). This is
   `GITHUB_APP_CLIENT_ID`. (The numeric App ID is not used.)
5. Scroll to **Private keys** → **Generate a private key**. A `.pem` file downloads.
   It is a secret: never commit it or paste it into an issue or chat.
6. Convert it to one line of base64. This is `GITHUB_APP_PRIVATE_KEY_BASE64`:

   ```bash
   # macOS (copies to the clipboard)
   base64 -i ~/Downloads/<app-name>.<date>.private-key.pem | tr -d '\n' | pbcopy
   # Linux
   base64 -w0 ~/Downloads/<app-name>.<date>.private-key.pem
   ```

   Then move the `.pem` into a password manager and delete the download.
7. App sidebar → **Install App** → **Install** next to your account → **Only select
   repositories** → pick the GitReel repository → **Install**.
8. The browser now shows `https://github.com/settings/installations/<NUMBER>`.
   `<NUMBER>` is `GITHUB_APP_INSTALLATION_ID`.

### 1.3 Optional: check the credentials locally

Put the four values in `.env.local` (git-ignored) and run:

```bash
pnpm github:check            # one row per source: limit, remaining, reset, status
pnpm github:check <a-public-login>   # also runs one real lookup and prints its cost
```

Pass: two rows, `pat#1` and `app`, both with `limit 5000` and status `ok`, and no
"may share an identity" warning. The script redacts every secret from its output.

### 1.4 Cron secret → `CRON_SECRET`

```bash
openssl rand -hex 32
```

Copy the output. Vercel Cron sends it as `Authorization: Bearer <CRON_SECRET>` to the
daily warm-up job; without it the job refuses every request.

---

## 2. Create the Vercel project

1. [vercel.com](https://vercel.com) → **Add New…** → **Project**.
2. **Import Git Repository** → pick your GitReel repository → **Import**. (If it isn't
   listed, use **Adjust GitHub App Permissions** to grant Vercel access to it.)
3. On the configure screen:
   - **Framework Preset:** Next.js (detected).
   - **Root Directory:** `./`.
   - **Build and Output Settings:** leave the defaults. Vercel detects pnpm from
     `pnpm-lock.yaml` and runs `pnpm install` and `pnpm build` (`next build`).
4. **Don't add environment variables yet, and don't deploy if you can avoid it.** If the
   first deploy starts anyway, let it finish: without credentials it runs in fixtures
   mode, which is harmless. You will redeploy in step 5.

### 2.1 Node.js 24 and pnpm

1. Project → **Settings** → **Build and Deployment** → **Node.js Version** → **24.x** →
   **Save**. (`package.json` also declares `"engines": { "node": ">=24 <25" }`, which
   Vercel honours.)
2. To build with the exact pnpm version pinned in `package.json` (`packageManager`),
   add the environment variable `ENABLE_EXPERIMENTAL_COREPACK` = `1` for all
   environments in step 4. Without it Vercel uses its own pnpm version for the lockfile,
   which also works but may differ from local development.

### 2.2 Function region

Project → **Settings** → **Functions** → **Function Region**. Note the region (the
default is Washington, D.C., USA, `iad1`). Keep it; you'll pick the matching Redis region
next. Hobby runs functions in a single region.

---

## 3. Add Upstash Redis (free)

Redis gives every function instance a shared cache, cross-instance de-duplication and
the per-IP limit on uncached lookups. Without it the app still works, with a
per-instance memory cache only.

1. Project → **Storage** → **Create Database** (or **Browse Marketplace**) → **Upstash**
   → **Upstash for Redis** → **Continue**.
2. Accept the terms and create an Upstash account if asked.
3. **Plan:** **Free**. **Primary region:** the AWS region matching your function region
   (for `iad1`, choose **US East (N. Virginia), us-east-1**). No read regions.
   **Name:** e.g. `gitreel-cache`. **Create**.
4. **Connect Project** → choose the GitReel project.
   - **Environments: tick Production only.** Untick Preview and Development.
   - Keep the default environment-variable prefix (`KV`). The integration adds
     `KV_REST_API_URL`, `KV_REST_API_TOKEN` and a few other variables; GitReel reads
     `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` /
     `UPSTASH_REDIS_REST_TOKEN` if you set those by hand instead).
   - **Connect**.

> **Why Production only:** cache keys are `wrapped:{year}:{login}` and don't depend on
> the data mode. A preview in fixtures mode resolves every real login to "not found".
> If it shared the production database, it would write "not found" entries for real
> people, and production would show them for up to an hour. If you want Redis on
> previews, create a **second** database for Preview.

---

## 4. Enter the environment variables

Project → **Settings** → **Environment Variables**. For each row: enter the key and value,
tick the environments, turn on **Sensitive** where the table says so, then **Save**.
Sensitive values can't be read back later, so keep the originals in your password
manager.

| Key | Value | Environments | Sensitive |
|---|---|---|---|
| `GITHUB_DATA_MODE` | `live` | Production | no |
| `GITHUB_TOKENS` | the fine-grained PAT from 1.1 (comma-separated if several) | Production | **yes** |
| `GITHUB_APP_CLIENT_ID` | the Client ID from 1.2 (`Iv…`) | Production | **yes** |
| `GITHUB_APP_INSTALLATION_ID` | the installation number from 1.2 | Production | **yes** |
| `GITHUB_APP_PRIVATE_KEY_BASE64` | the one-line base64 key from 1.2 | Production | **yes** |
| `CRON_SECRET` | the output of `openssl rand -hex 32` from 1.4 | Production | **yes** |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1` | Production, Preview, Development | no |
| `GITHUB_DATA_MODE` | `fixtures` | Preview | no |

Leave these **unset**:

- `NEXT_PUBLIC_SITE_URL`. Until you have a custom domain, the app uses Vercel's
  production URL (`https://<project>.vercel.app`) automatically, through the system
  variable `NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL`. That needs **Settings →
  Environment Variables → Automatically expose System Environment Variables** to stay
  on (the default).
- `ENABLE_DEV_ROUTES`. **Never set it on a deploy.** It exposes the `/dev/*` scrubbing
  and export tools.
- The kill switches `DISABLE_OG`, `FEATURED_ONLY` and `NEXT_PUBLIC_ASSET_CDN`. They are
  off when unset; see [OPERATIONS.md](OPERATIONS.md#kill-switches).

Optional tuning (defaults shown; leave unset unless you have a reason):

| Key | Default | Meaning |
|---|---|---|
| `GITHUB_TIMEOUT_MS` | `8000` | timeout for one GitHub request |
| `WRAPPED_FRESH_TTL_SECONDS` | `43200` (12 h) | how long a profile is served as fresh |
| `WRAPPED_HARD_TTL_SECONDS` | `604800` (7 d) | how long a stale profile can still be served |
| `NEGATIVE_TTL_SECONDS` | `3600` (1 h) | how long "user not found" is cached (organizations: 24 h) |
| `RATE_LIMIT_UNCACHED_PER_MIN` | `20` | uncached lookups per IP per minute (needs Redis) |

Preview deployments get `GITHUB_DATA_MODE=fixtures`: they need no secrets, use no GitHub
quota and can be opened at `/fixture-polyglot` and the other `fixture-*` logins.

---

## 5. Deploy

Environment variables apply only to new deployments.

1. Project → **Deployments** → the latest deployment → **⋯** → **Redeploy** (keep "Use
   existing Build Cache" unticked) → **Redeploy**. Or push a commit to `main`.
2. Wait for **Ready**. Then open **Logs** (Project → **Logs**), open one profile page
   (`https://<host>/<login>`) once, and look for:
   - `"event":"data_source"` with `"mode":"live"`;
   - `"event":"cache_store"` with `"kind":"redis"`. If it says `"kind":"memory"`, the
     Redis variables aren't reaching Production: check step 3.4.

### 5.1 Check the deploy

Replace `<host>` with your production host (e.g. `gitreel-yourname.vercel.app`) and
`<login>` with a real public GitHub login (your own is a good first test).

```bash
# Landing: 200, CDN-cacheable, security headers present
curl -sI https://<host>/ | grep -iE '^(HTTP|cache-control|content-security-policy|referrer-policy|permissions-policy|x-content-type-options)'

# A live profile: 200 (or 308 to the canonical letter case)
curl -sI https://<host>/<login> | grep -iE '^(HTTP|cache-control|location|x-vercel-cache)'

# The JSON API: 200, then `x-gitreel-cache: fresh` on the second call
curl -s -o /dev/null -D - https://<host>/api/wrapped/<login> | grep -iE '^(HTTP|cache-control|x-gitreel-cache)'
curl -s -o /dev/null -D - https://<host>/api/wrapped/<login> | grep -iE '^(HTTP|x-gitreel-cache)'

# The profile's Open Graph image: 200, image/png, 12 h CDN cache
curl -sI https://<host>/<login>/opengraph-image | grep -iE '^(HTTP|content-type|cache-control)'

# Must be closed
curl -s -o /dev/null -w '%{http_code}\n' https://<host>/dev/scenes   # 404
curl -s -o /dev/null -w '%{http_code}\n' https://<host>/api/cron/warm # 401
```

Expected headers:

| Path | `cache-control` |
|---|---|
| `/` | `s-maxage=3600, stale-while-revalidate=…` |
| `/<login>` | `s-maxage=43200, stale-while-revalidate=…` |
| `/api/wrapped/<login>` | `public, s-maxage=3600, stale-while-revalidate=86400` |
| `/<login>/opengraph-image` | `public, s-maxage=43200, stale-while-revalidate=86400` |

Every response also carries `content-security-policy`, `referrer-policy:
strict-origin-when-cross-origin`, `permissions-policy` and `x-content-type-options:
nosniff`.

Then open `https://<host>/<login>` in a browser: the story should play, and **Get
video** should produce an MP4.

---

## 6. Verify the cron job

`vercel.json` schedules `GET /api/cron/warm` once a day at 06:00 UTC. It re-fetches the
featured profiles listed in `src/config/featured.ts`, so the landing page's cards are
always cache hits. (On Hobby, Vercel may run a daily job at any point within that hour.)

1. Project → **Settings** → **Cron Jobs**: `/api/cron/warm` is listed with schedule
   `0 6 * * *` and is enabled. Crons only run on production deployments.
2. Don't wait for tomorrow: click **Run** next to the job.
3. Project → **Logs**, filter on the path `/api/cron/warm`: the request returned `200`,
   and a log line `"event":"cron_warm"` shows `{"ok":N,"error":0,"skipped":0}`, where N
   is the number of featured profiles.
4. Open one featured profile from the landing page: the story starts quickly (a cache
   hit). The landing page itself is refreshed hourly, so the archetype chips on its
   featured cards appear within an hour of the first warm-up.

If the job returns `500` with `CRON_SECRET is not configured`, the variable is missing
from Production; add it and redeploy. `401` means the secret doesn't match.

---

## 7. Validate link previews

Social sites cache previews, so do this once the deploy is final.

- **Slack:** paste `https://<host>/<login>` into a DM to yourself. The unfurl shows the
  title, description and the 1200×630 card with the avatar and stats.
- **LinkedIn:** open the [Post Inspector](https://www.linkedin.com/post-inspector/),
  enter the URL and **Inspect**. This also refreshes LinkedIn's cache.
- **X:** start a new post with the URL and wait for the card preview in the composer
  (there is no separate validator any more). Don't publish if you only want to check.
- Also check the landing page URL `https://<host>/`, which uses the static brand card.

If a preview shows an old image after a change, the site's cache is the cause: LinkedIn
refreshes on **Inspect**; Slack and X refresh on their own within a day.

---

## 8. Adding a custom domain later

Changing the domain needs **no code change**:

1. Project → **Settings** → **Domains** → **Add Domain** → enter the domain → follow the
   DNS instructions (an `A` record for an apex domain, a `CNAME` for a subdomain) until it
   shows **Valid Configuration**.
2. **Settings** → **Environment Variables** → add `NEXT_PUBLIC_SITE_URL` =
   `https://your.domain` (no trailing slash) for **Production**.
3. **Redeploy** production (step 5). `NEXT_PUBLIC_*` values are baked in at build time,
   so the redeploy is required. It also starts a fresh page cache, so canonical URLs,
   `og:url`, the Open Graph card footer, share captions and the video watermark all pick
   up the new host.
4. Re-run the link-preview checks in step 7 with the new domain.

To rename the product as well, change `APP_NAME` in `src/config/app.ts`, commit and
push.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Every profile says "not found" | Production is in fixtures mode | Set `GITHUB_DATA_MODE=live` for Production and redeploy |
| `data_source_config_invalid` in the logs | live mode without any credentials | Check `GITHUB_TOKENS` / the three `GITHUB_APP_*` variables |
| `github_app_config_invalid` | the private key isn't valid one-line base64 | Re-run the `base64` command in 1.2 and update the variable |
| `token_disabled` | GitHub rejected a token (revoked or expired) | Rotate it: [OPERATIONS.md § Key rotation](OPERATIONS.md#key-rotation) |
| `cache_store` says `memory` | Redis isn't connected to Production | Step 3.4, then redeploy |
| Build fails on the Node version | the project isn't on Node 24 | Step 2.1 |
