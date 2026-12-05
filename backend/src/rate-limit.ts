import { createMiddleware } from 'hono/factory';
import type { Env } from './env';

/**
 * Per-client limit backed by the Workers Rate Limiting binding (limit and
 * period are set in wrangler.jsonc). Counts are per Cloudflare location and
 * eventually consistent, so this is abuse protection, not exact accounting.
 * The client IP is the only identifier an anonymous visitor has.
 */
export const rateLimit = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  const limiter = c.env.RATE_LIMITER;
  if (limiter) {
    const key = c.req.header('cf-connecting-ip') ?? 'unknown-client';
    const { success } = await limiter.limit({ key });
    if (!success) return c.json({ error: 'Too many requests, please try again in a minute.' }, 429);
  }
  await next();
});
