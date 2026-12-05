import { Hono } from 'hono';
import { deleteAllAnalyses, deleteAnalysis, getAnalysis, insertAnalysis, latestScoreFor, listAnalyses } from './db';
import type { Env } from './env';
import { HttpError } from './errors';
import { rateLimit } from './rate-limit';
import type { FetchFn } from './security/dns';
import { fetchHtmlSafely } from './security/safe-fetch';
import { parseSeo } from './seo/parse';
import { calculateScore } from './seo/score';
import { visitor, type VisitorVariables } from './visitor';

export interface AppOptions {
  /** Outbound fetch used for DNS-over-HTTPS and page requests. Injected in tests. */
  fetch?: FetchFn;
}

const MAX_URL_LENGTH = 2048;

export function createApp(options: AppOptions = {}) {
  const app = new Hono<{ Bindings: Env; Variables: VisitorVariables }>();

  // Sets c.var.visitor: history is per browser (see ./visitor.ts).
  app.use('/api/seo/*', visitor);

  app.post('/api/seo/analyze', rateLimit, async (c) => {
    const body = await c.req.json<{ url?: unknown }>().catch(() => null);
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!url) return c.json({ error: 'URL is required' }, 400);
    if (url.length > MAX_URL_LENGTH) return c.json({ error: 'URL is too long.' }, 400);

    const page = await fetchHtmlSafely(url, { fetch: options.fetch });
    const data = parseSeo(page.html);
    const { score, scoreBreakdown } = calculateScore(data);

    const previousScore = await latestScoreFor(c.env.DB, c.var.visitor, url);
    const analysis = await insertAnalysis(c.env.DB, c.var.visitor, { url, ...data, score, scoreBreakdown });
    return c.json({ ...analysis, previousScore });
  });

  app.get('/api/seo/history', async (c) => c.json(await listAnalyses(c.env.DB, c.var.visitor)));

  // Any browser may open one analysis by id: that is how shared report links work.
  app.get('/api/seo/history/:id', async (c) => {
    const analysis = await getAnalysis(c.env.DB, c.req.param('id'));
    return analysis ? c.json(analysis) : c.json({ error: 'Analysis not found' }, 404);
  });

  app.delete('/api/seo/history/:id', rateLimit, async (c) => {
    const deleted = await deleteAnalysis(c.env.DB, c.var.visitor, c.req.param('id'));
    return deleted ? c.json({ message: 'Deleted' }) : c.json({ error: 'Analysis not found' }, 404);
  });

  app.delete('/api/seo/history', rateLimit, async (c) => {
    await deleteAllAnalyses(c.env.DB, c.var.visitor);
    return c.json({ message: 'All analyses deleted' });
  });

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  // Only /api/* runs the Worker first (assets.run_worker_first). Anything else
  // that reaches us is handed back to the static assets / SPA fallback.
  app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    console.error(err);
    const analyzing = c.req.path === '/api/seo/analyze';
    return c.json({ error: analyzing ? 'Failed to analyze URL' : 'Something went wrong. Please try again.' }, 500);
  });

  return app;
}
