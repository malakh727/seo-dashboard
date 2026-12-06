# SEO Analytics Dashboard

A web application that analyzes SEO elements of any given URL and presents the results in a clean, interactive dashboard.

**Live demo:** https://seo-dashboard.malak-hasan727.workers.dev

<img width="1833" height="892" alt="image" src="https://github.com/user-attachments/assets/4a7c3bee-a92a-4ce0-8ca9-acd515b6b5e7" />

---

## Features

- Analyze page title and meta description with character-count guidance
- Extract and display heading structure (H1, H2)
- Open Graph tag analysis (og:title, og:description, og:image preview)
- Canonical URL detection
- Image count and missing alt-text reporting
- Word count analysis
- SEO scoring system (0–100) with per-criterion breakdown, calculated server-side
- Score delta tracking vs. previous analysis of the same URL (returned by the API as `previousScore`)
- Persistent analysis history stored in Cloudflare D1, private to each browser without an account (the list shows the newest 200)
- Score trend charts per domain
- Side-by-side URL comparison
- Shareable report links (`/report?id=<id>`)
- Copy results to clipboard
- Export results as JSON
- Clean, responsive UI with loading skeletons
- SSRF protection when fetching pages:
  - only `http`/`https`, no credentials in the URL
  - blocks `localhost`, `*.localhost`, `*.local`, `*.internal` and private/reserved IPv4 and IPv6 addresses (including `169.254.169.254`, `[::1]`, IPv4-mapped IPv6 and decimal/hex IPv4 forms)
  - resolves the hostname over DNS-over-HTTPS and rejects it if any A/AAAA answer is private
  - follows at most 5 redirects and re-checks every hop
  - 10 s timeout, parses only `text/html` / `application/xhtml+xml`, reads at most 2 MB
- Rate limiting (10 analyses or deletes per minute per client IP) with the Workers Rate Limiting binding

---

## Tech Stack

### Frontend

- Angular 21
- Tailwind CSS

### Backend

- Cloudflare Workers (one Worker serves the frontend and the API)
- Hono
- Cheerio (`cheerio/slim`, htmlparser2)
- Cloudflare D1 (SQLite)
- Vitest with `@cloudflare/vitest-plugin` (tests run in the Workers runtime)

---

## How It Works

1. User enters a URL in the frontend
2. Request is sent to the API on the same origin (`/api/seo/analyze`)
3. The Worker validates the URL, checks its DNS answers, and fetches the page HTML (re-checking every redirect)
4. HTML is parsed with Cheerio to extract SEO-related data
5. The Worker calculates the SEO score (0–100) and saves the full analysis to D1
6. Frontend displays the result and updates this browser's history from the database

---

## Local Development

Requirements: Node.js 24. You do not need a Cloudflare account to run the app locally.

```bash
git clone https://github.com/malakh727/seo-dashboard.git
cd seo-dashboard

npm install                 # Worker toolchain: wrangler, vitest, hono, cheerio
npm run build               # installs frontend deps and builds Angular
npm run db:migrate:local    # creates the table in a local D1 database (.wrangler/state)
npm run dev                 # wrangler dev: UI + API on http://localhost:8787
```

For live reload while you work on the UI, keep `npm run dev` running and start the Angular dev server in a second terminal:

```bash
npm run dev:frontend        # http://localhost:4200, proxies /api to http://localhost:8787
```

Tests:

```bash
npm test                    # backend tests (run inside workerd)
npm run typecheck
```

### Project layout

```
wrangler.jsonc            Worker config: assets, D1, rate limiter
backend/src/              Hono API (Worker entry: index.ts)
backend/src/security/     URL guard, IP ranges, DNS-over-HTTPS, safe fetch
backend/migrations/       D1 schema
backend/test/             Vitest tests
frontend/                 Angular app (built to frontend/dist/frontend/browser)
```

---

## Deployment

The app runs as one Cloudflare Worker on the Free plan. The Worker serves the Angular build as static assets and handles `/api/*`, and it stores data in D1.
Deploys use the Cloudflare dashboard's Git integration (Workers Builds): build command `npm run build`, deploy command `npx wrangler deploy`.
Before the first deploy, create the D1 database and apply the migration.
See [DEPLOY.md](DEPLOY.md) for the step-by-step setup, the post-deploy checks, and known limitations.

---

## API Endpoints

### Analyze a URL

**POST** `/api/seo/analyze`

Request body:
```json
{ "url": "https://example.com" }
```

Response:
```json
{
  "_id": "7f9b60df-d0f3-49b8-a2e4-3cc490a5903f",
  "url": "https://example.com",
  "analyzedAt": "2026-04-04T17:23:51.102Z",
  "title": "Example Domain",
  "metaDescription": "This is an example description.",
  "h1": ["Example Domain"],
  "h2": ["Section One", "Section Two"],
  "ogTitle": "Example Domain",
  "ogDescription": "An example OG description.",
  "ogImage": "https://example.com/og-image.png",
  "canonicalUrl": "https://example.com/",
  "imageCount": 3,
  "imagesWithoutAlt": 1,
  "wordCount": 412,
  "score": 85,
  "scoreBreakdown": [
    { "label": "Page title present", "points": 10, "maxPoints": 10, "passed": true },
    { "label": "Title length (30–60 chars)", "points": 15, "maxPoints": 15, "passed": true }
  ],
  "previousScore": 70
}
```

`previousScore` is the score of the previous analysis of the same URL, or `null` on the first run.

Errors return `{ "error": "<message>" }` with these status codes:

| Status | Meaning |
|---|---|
| `400` | Missing or invalid URL, credentials in the URL, hostname does not resolve, site unreachable |
| `403` | Private, internal or reserved address (directly, through DNS, or through a redirect) |
| `408` | The page did not respond within 10 seconds |
| `415` | The response is not HTML |
| `429` | Rate limit reached |
| `502` | The site returned an error status, or sent too many or broken redirects |

### History

History belongs to the browser that made it. On the first API request the Worker sets an anonymous `seo_visitor` cookie (a random id; `HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS). Each analysis stores only the SHA-256 hash of that id. The history list, `previousScore` and both delete routes only see the current browser's analyses. One analysis can be opened by anyone who has its id, which is how share links work.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/seo/history` | This browser's newest 200 analyses (sorted by date desc) |
| `GET` | `/api/seo/history/:id` | One analysis by ID, from any browser (used by share links) |
| `DELETE` | `/api/seo/history/:id` | Delete one of this browser's analyses (404 for anyone else's) |
| `DELETE` | `/api/seo/history` | Delete all of this browser's analyses |

---

## Future Improvements

- Performance metrics integration (Core Web Vitals)
- Authentication and user accounts (history is tied to a browser cookie, so it does not follow you to another device)
- Competitor comparison mode (in progress)

---

## License

This project is for educational and portfolio purposes.
