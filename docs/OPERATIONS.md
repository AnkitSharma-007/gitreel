# Operating GitReel

How to keep a GitReel deploy healthy and inside free-tier limits: what to check during
launch week, what each kill switch does, and how to rotate keys. Setup is in
[DEPLOY.md](DEPLOY.md).

## Why this matters on Hobby

Vercel Hobby has **no spend cap**. If a project goes over a monthly allotment, Vercel
can **pause** it (typically until the 30-day window resets) rather than bill you. So the
job during a traffic spike is to shed load before an allotment runs out.

Hobby allotments per month at the time of writing (check **Usage** for the current
numbers, which Vercel shows next to your usage):

| Allotment | Hobby limit | What uses it in GitReel |
|---|---|---|
| CDN (edge) requests | 1,000,000 | every file a visitor's browser loads; ~40 per first story view, far fewer on repeat views |
| Fast Data Transfer | 100 GB | page, JS, fonts, audio, Lottie; ~1–2 MB per first visit |
| Function invocations | 1,000,000 | profile page renders on a cache miss, the API, avatars, OG images, cron |
| Active CPU | 4 hours | the same functions; OG images are the heaviest (tens of ms each) |

Video rendering and encoding run entirely in the visitor's browser and cost nothing on
the server.

The other two budgets:

- **Upstash Redis (free):** 500,000 commands per month. A cache hit is about 1 command;
  a miss is about 6–7 (read, lock, rate limit, write, unlock).
- **GitHub GraphQL:** 5,000 points per hour **per identity** (your token and the GitHub
  App are separate identities). One uncached lookup costs about 1 point. Cache hits cost
  nothing.

---

## Launch-week daily checks

Do these once a day for the first week, and after any spike (a viral post, a newsletter
mention).

### 1. Vercel Usage

Vercel dashboard → your account (top-left) → **Usage**, period **current billing
cycle**.

| Metric | Healthy | Act when |
|---|---|---|
| Edge Requests | well under the line for the day of the month (e.g. < 50% on day 15) | projected to pass 80% before the cycle resets |
| Fast Data Transfer | same | same |
| Function Invocations | same | same |
| Active CPU | same | same |

Also open **Project → Observability** (or **Logs**) to see which routes are busiest. A
sudden rise in `/[username]/opengraph-image` usually means a crawler; a rise in
`/api/wrapped/*` means someone is scripting the API.

What to do: see [Kill switches](#kill-switches), in the order listed there.

### 2. Upstash

[console.upstash.com](https://console.upstash.com) → your database → **Usage**:

- **Commands this month** vs 500,000. If you're on track to pass it, either accept
  pay-as-you-go (set a **budget** in the Upstash billing settings first) or raise
  `WRAPPED_FRESH_TTL_SECONDS` so cached profiles are served longer.
- **Storage** stays tiny (each profile is ~3–5 KB and expires after 7 days).

### 3. GitHub rate limit

From your machine, with the same credentials as production in `.env.local`:

```bash
pnpm github:check
```

It prints one row per identity with `remaining` and `resetAt`. Because limits are per
identity, this shows the production buckets too. Each `remaining` resets hourly.

- **Healthy:** `remaining` well above 1,000 on each row.
- **Low (< 500) more than once a day:** add capacity with a fine-grained token from a
  second GitHub account (comma-separated in `GITHUB_TOKENS`), or raise the cache TTLs.
- **Exhausted:** visitors with a cached profile still get it (stale data is served for
  up to 7 days); new lookups get a friendly "rate limited, try again in N minutes"
  state. It resolves itself at `resetAt`.

### 4. Logs

Project → **Logs**. Server logs are JSON lines with an `event` field. Worth searching for:

| Event | Meaning | Action |
|---|---|---|
| `cron_warm` | daily warm-up summary `{ok, error, skipped}` | `error > 0`: check the featured logins still exist |
| `token_pool_exhausted` | every GitHub identity is out of points | see "GitHub rate limit" above |
| `token_disabled` | GitHub rejected a token (revoked or expired) | rotate it (below) |
| `github_app_config_invalid` / `github_app_config_incomplete` | the App's variables are wrong or partial; only the PATs are used | fix the variables, redeploy |
| `cache_store` with `"kind":"memory"` | Redis isn't connected | check the Upstash integration, redeploy |
| `cache_read_failed` / `cache_write_failed` | Redis errors (requests still succeed) | check the Upstash status page |
| `ratelimit_uncached` | an IP hit the per-IP limit on uncached lookups | normal in small numbers; many from a few IPs means scraping |
| `wrapped_unexpected_error` | a bug | open an issue with the log line (it contains no secrets) |

Logs never contain tokens, keys or raw IP addresses (IPs are hashed before use).

---

## Kill switches

Each switch is an environment variable. To flip one:

1. Project → **Settings** → **Environment Variables** → add or edit the variable for
   **Production** (`true`, `1`, `yes` or `on` turns it on; delete it or set `false` to
   turn it off).
2. **Deployments** → latest production deployment → **⋯** → **Redeploy**.

The redeploy is what applies it, and it also starts a fresh page cache. Flip them in
this order, from least to most visible to visitors.

### `RATE_LIMIT_UNCACHED_PER_MIN` (tuning, default `20`)

Uncached lookups allowed per IP per minute. Lower it (e.g. `5`) if logs show a few IPs
scripting lookups. Cached profiles are never limited. Needs Redis.

### Cache TTLs (tuning)

Raise `WRAPPED_FRESH_TTL_SECONDS` (default `43200`, 12 h) to e.g. `86400` to halve
GitHub calls, background refreshes and Redis writes for popular profiles. Stats get up to
a day old; older data gets a "Showing data from {date}" note in the story.

### `NEXT_PUBLIC_ASSET_CDN=jsdelivr`

Loads the Lottie animation engine (the dotLottie WASM, the largest single file) from the
public jsDelivr CDN instead of your deployment. It saves Vercel transfer and one request
per story view.

Trade-off: visitors' browsers then make a request to a third party (jsDelivr), and the
Content Security Policy allows `https://cdn.jsdelivr.net` for it. If you turn it on,
update the privacy statement in `README.md` to say so. Use it when **Fast Data Transfer**
is the allotment running out.

### `DISABLE_OG=true`

Stops rendering per-profile Open Graph images. Link previews show the static brand card
instead of the profile card, and the per-profile image route redirects to it. Saves CPU
and invocations when crawlers or a viral share hammer the OG route. Use it when **Active
CPU** or **Function Invocations** is running out and the Observability view shows the OG
route on top.

### `FEATURED_ONLY=true`

The strongest switch. Only already-cached profiles and the featured profiles are served.
Any other new lookup gets a friendly "we're a little busy" page, and the API answers
`429` with `Retry-After: 300`. GitHub and the per-IP limiter are not touched for those,
and stale non-featured profiles are served without a background refresh. Use it when
the project is close to being paused, then turn it off when the spike passes.

### Last resort

If an allotment is about to run out anyway, a paused project is the outcome Hobby gives
you. The repository and README stay up, and anyone can run their own copy
([SELF_HOSTING.md](SELF_HOSTING.md)). Upgrading the Vercel team to Pro needs no code
change.

---

## Key rotation

Rotate every secret **once a year** (fine-grained tokens expire within a year anyway),
and **immediately** if one may have leaked. For each one: create the new secret first,
deploy it, check it works, then revoke the old one. Visitors see no downtime.

After updating a variable in Vercel, always **Redeploy** production; a running
deployment keeps the old value.

### Fine-grained PAT (`GITHUB_TOKENS`)

1. Create a new token exactly as in [DEPLOY.md § 1.1](DEPLOY.md#11-fine-grained-personal-access-token--github_tokens).
2. Vercel → **Settings → Environment Variables** → `GITHUB_TOKENS` → **Edit** → replace
   the old token with the new one (keep any other comma-separated tokens) → **Save**.
3. **Redeploy** production.
4. Update `.env.local` too and run `pnpm github:check`: the row is `ok`.
5. GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained
   tokens** → the old token → **Delete**.

### GitHub App private key (`GITHUB_APP_PRIVATE_KEY_BASE64`)

A GitHub App can have several active keys, so this has no gap.

1. GitHub → **Settings → Developer settings → GitHub Apps** → your app → **Private
   keys** → **Generate a private key**.
2. Convert it to one-line base64 ([DEPLOY.md § 1.2](DEPLOY.md#12-github-app--github_app_client_id-github_app_installation_id-github_app_private_key_base64), step 6).
3. Vercel → `GITHUB_APP_PRIVATE_KEY_BASE64` → **Edit** → paste → **Save** → **Redeploy**.
4. Update `.env.local`, run `pnpm github:check`: the `app` row is `ok`.
5. Back on the app page → **Private keys** → **Delete** the old key. Delete the `.pem`
   download.

If the App itself is compromised: it can only read public data. Uninstall it from
**Settings → Applications → Installed GitHub Apps → Configure → Uninstall**, and the
deploy falls back to the PATs automatically.

### `CRON_SECRET`

1. `openssl rand -hex 32`.
2. Vercel → `CRON_SECRET` → **Edit** → paste → **Save** → **Redeploy**. Vercel Cron
   picks up the new value with the deployment.
3. **Settings → Cron Jobs** → **Run** on `/api/cron/warm`, then check the logs for a
   `200` and a `cron_warm` line.

### Upstash token

If the Redis REST token may have leaked: Upstash console → your database → reset the
token / password, then make sure the project's `KV_REST_API_TOKEN` (Vercel →
**Settings → Environment Variables**, managed by the integration) holds the new value,
and **Redeploy**. Check the logs for `cache_store` with `"kind":"redis"`.

---

## Yearly rollover

Moving to a new year is a short, separate procedure: [NEW_YEAR.md](NEW_YEAR.md).
