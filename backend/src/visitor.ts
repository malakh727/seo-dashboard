import { getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import type { Env } from './env';

export const VISITOR_COOKIE = 'seo_visitor';

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365;
const RANDOM_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface VisitorVariables {
  /** SHA-256 (hex) of this browser's visitor cookie. Owner key for history rows. */
  visitor: string;
}

/**
 * History belongs to the browser that made it, without accounts. Each browser
 * gets a random id in an HttpOnly cookie; rows store only its SHA-256 hash, so
 * the database never holds a value that could be sent back as the cookie.
 * SameSite=Lax keeps other sites from making a browser delete its history.
 */
export const visitor = createMiddleware<{ Bindings: Env; Variables: VisitorVariables }>(async (c, next) => {
  let id = getCookie(c, VISITOR_COOKIE);
  if (!id || !RANDOM_UUID.test(id)) {
    id = crypto.randomUUID();
    setCookie(c, VISITOR_COOKIE, id, {
      path: '/api',
      httpOnly: true,
      sameSite: 'Lax',
      // Plain http only happens in local development (wrangler dev).
      secure: new URL(c.req.url).protocol === 'https:',
      maxAge: ONE_YEAR_IN_SECONDS,
    });
  }
  c.set('visitor', await sha256Hex(id));
  await next();
});

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
