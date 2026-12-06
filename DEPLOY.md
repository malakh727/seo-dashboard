# Deploying to Cloudflare (Workers Free plan)

## 1. Architecture

- One Cloudflare Worker, named `seo-dashboard`, configured in `wrangler.jsonc` at the repo root.
- The Worker serves the Angular build (`frontend/dist/frontend/browser`) as static assets. Unknown paths such as `/report` and `/history` get `index.html`, so client-side routing works.
- Requests to `/api/*` run the Worker first. The API is a Hono app in `backend/src`.
- Data lives in Cloudflare D1 (SQLite): one `analyses` table, created by `backend/migrations`.
- History is per browser: the API gives each browser an anonymous `HttpOnly` cookie and stores only its SHA-256 hash with each analysis (`backend/src/visitor.ts`, migration `0002`).
- The API fetches the target pages through `backend/src/security/` (SSRF checks, DNS-over-HTTPS, redirect checks, 10 s timeout, 2 MB cap). A Workers Rate Limiting binding limits the analyze and delete routes.

## 2. One-time setup

You need Node.js 24 and a Cloudflare account. Run these commands from the repo root.

```bash
npm install
npx wrangler login
```

### Create the D1 database

```bash
npx wrangler d1 create seo-dashboard
```

The command prints a `database_id`. Open `wrangler.jsonc` and replace the placeholder
`00000000-0000-0000-0000-000000000000` in `d1_databases[0].database_id` with this id.
Commit and push the change. The id is not a secret.

### Create the table in the remote database

```bash
npm run db:migrate:remote
# runs: npx wrangler d1 migrations apply seo-dashboard --remote
```

You must do this before the first deploy, and again each time you add a file to `backend/migrations/`.
Workers Builds does not run migrations for you.

You can also do this in the dashboard instead of the CLI. Go to **Storage & Databases > D1 > Create**, name the database `seo-dashboard`, and copy its id into `wrangler.jsonc`. Then paste the contents of each file in `backend/migrations/` into the database's **Console**, in order (`0001`, then `0002`), and run them. If you do it this way, `wrangler d1 migrations list --remote` will later show the migrations as not applied, so use the CLI if you plan to add migrations.

Why we do not use automatic provisioning: current Wrangler can create a D1 database at deploy time when `database_id` is left out. But the API token that Workers Builds creates for you has no D1 permissions, according to the Workers Builds docs. Also, the new database would still be empty until you apply the migration. Creating the database once by hand is the reliable path.

### Rate limiting

You do not need to set anything up. The `ratelimits` block in `wrangler.jsonc` creates the binding on deploy:
10 requests per 60 seconds per client IP, counted per Cloudflare location. `namespace_id` (`1001`) is any integer you choose, and it must be unique within your account.

The Cloudflare docs do not list a plan restriction for this binding. If a deploy is rejected because of `ratelimits`, delete that block. The API still works without it (with no rate limit), because the code checks whether the binding exists.

## 3. Cloudflare dashboard: Workers Builds

Go to **Workers & Pages > Create application**, choose **GitHub** (the import-a-repository flow), and select `seo-dashboard`.
This flow creates a **Worker**, which is correct for this repo. Do not create a Pages project.

| Setting | Value |
|---|---|
| Project name | `seo-dashboard` (must match `name` in `wrangler.jsonc`, or the build fails) |
| Production branch | `master` (this repo's default branch; merge `cloudflare-ready` into it first) |
| Root directory | `/` (repo root, leave empty) |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Build variable | `NODE_VERSION` = `24` |

Builds for non-production branches are optional. You can turn them off.

What happens during a build:

1. Workers Builds installs the root dependencies from `package-lock.json` (Wrangler, Hono, cheerio).
2. `npm run build` runs `npm ci` in `frontend/`, then `ng build`.
3. `npx wrangler deploy` bundles `backend/src/index.ts` and uploads it together with the assets.

## 4. After the deploy: checks

Replace `BASE` with your URL, for example `https://seo-dashboard.<your-subdomain>.workers.dev`.

```bash
BASE=https://seo-dashboard.<your-subdomain>.workers.dev

# 200 with a score and previousScore. -c/-b keep the visitor cookie, like a browser.
curl -s -c jar.txt -b jar.txt -X POST $BASE/api/seo/analyze -H 'content-type: application/json' -d '{"url":"https://example.com"}'

# 403: blocked by the SSRF guard
curl -s -X POST $BASE/api/seo/analyze -H 'content-type: application/json' -d '{"url":"http://169.254.169.254/"}'
curl -s -X POST $BASE/api/seo/analyze -H 'content-type: application/json' -d '{"url":"http://[::1]/"}'

# This browser's history contains the analysis; a new browser (no cookie) gets []
curl -s -b jar.txt $BASE/api/seo/history
curl -s $BASE/api/seo/history
```

Then check these in a browser:

- `/` loads the dashboard, and analyzing a URL shows a score.
- Analyze the same URL again. The score card shows the change from the previous run.
- `/history` lists the runs and shows a trend chart once a domain has two or more runs.
- **Share report** copies a `/report?id=…` link, and the link opens the saved report.
- Open `/history` in a private window. It is empty, and the share link still opens there.
- Send more than 10 analyses within a minute. The UI shows "Too many requests" (HTTP 429).
- In the dashboard, open the Worker's **Observability** (logs) tab and confirm there are no errors. Observability is enabled in `wrangler.jsonc`.

## 5. Local development

```bash
npm install                 # Worker toolchain (wrangler, vitest, hono, cheerio)
npm run build               # installs frontend deps and builds Angular into frontend/dist/frontend/browser
npm run db:migrate:local    # creates the table in the local D1 (.wrangler/state)
npm run dev                 # wrangler dev: UI + API on http://localhost:8787
```

`wrangler dev` serves the last Angular build. To get live reload while you work on the UI, keep `npm run dev` running and also start:

```bash
npm run dev:frontend        # ng serve on http://localhost:4200, proxies /api to localhost:8787
```

Tests and type checks:

```bash
npm test                    # backend tests, run inside workerd via @cloudflare/vitest-plugin
npm run typecheck           # tsc for backend/
```

`wrangler dev` and `npm run db:migrate:local` use a local copy of the database in `.wrangler/state` (git-ignored), never the real one.
`wrangler dev` makes real outbound requests (DoH and the target pages), so you need internet access.

## 6. Status / needs more work

- **History is per browser, not per person.** Clearing cookies, a private window or another device starts an empty history. The old rows stay in D1 and their share links still open, but no one sees them in a list. Rows from before migration `0002` have no owner and are hidden the same way.
- **Nothing deletes old rows.** Every new browser adds rows that nobody else sees. If storage grows, add a scheduled cleanup (a Cron Trigger that deletes rows older than, say, 90 days).
- **History list is capped** at each browser's newest 200 analyses. Older rows stay in D1 and are still reachable through `/report?id=`.
- **CPU limit.** The Workers Free plan allows 10 ms of CPU time per request. Parsing large pages can go over that. Rough Node.js timings with `cheerio/slim`: about 7 ms for a 180 KB page and 26 ms for a 780 KB page. Very large pages may fail with error 1102. If this happens often, parse less of the page, switch the parser to the built-in `HTMLRewriter`, or move to Workers Paid.
- **DNS rebinding.** The DoH check and the real `fetch` resolve the name separately, so a hostile DNS server could answer differently the second time. Workers have no route into a private network, which limits the impact. The guard cannot pin the checked IP for the fetch.
- **Rate limits are approximate.** They are counted per Cloudflare location and are eventually consistent. They are keyed by client IP, so users behind a shared IP share one limit.
- **Free plan quotas:** 100,000 Worker requests per day. D1 allows 5 million rows read and 100,000 rows written per day. Each history page load reads up to 200 rows.
- **No data migration.** Old MongoDB data and old share links (ObjectId ids) are not carried over. New ids are UUIDs.
- **No prerendering.** The Angular app is client-side rendered only, so search engines see an empty shell for `/`.
- **Frontend unit tests:** `ng test` does not compile, because `frontend/src/app/app.spec.ts` tests members that moved from `App` to `HomePage`. This was already broken before the Cloudflare changes.
