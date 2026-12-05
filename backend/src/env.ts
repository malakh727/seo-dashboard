/** Bindings declared in wrangler.jsonc. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Workers Rate Limiting binding. Optional so the API still runs if it is removed. */
  RATE_LIMITER?: RateLimit;
}
