import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { fakeNetwork, html, pageRequests } from './helpers/fake-network';

const GOOD_PAGE = `<html><head>
  <title>Example Domain - A Test Page With A Good Title</title>
  <meta name="description" content="Short">
</head><body><h1>Example</h1><h2>Part</h2><p>Hello world</p><img src="x.png"></body></html>`;

const DNS = { 'example.com': ['93.184.215.14'], 'slow.example.com': ['93.184.215.14'] };

let ipCounter = 0;
/** Each call looks like a new client, so the rate limiter does not interfere. */
const freshIp = () => `198.51.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

function setup(pages: Parameters<typeof fakeNetwork>[0]['pages'] = { 'https://example.com/': () => html(GOOD_PAGE) }) {
  const network = fakeNetwork({ dns: DNS, pages });
  const app = createApp({ fetch: network });

  /** One browser: it keeps the visitor cookie the API sets and sends it back. */
  const browser = () => {
    let cookie: string | undefined;
    const call = async (path: string, init: RequestInit = {}, bindings: object = env) => {
      const headers = new Headers(init.headers);
      if (!headers.has('cf-connecting-ip')) headers.set('cf-connecting-ip', freshIp());
      if (cookie && !headers.has('cookie')) headers.set('cookie', cookie);
      const res = await app.request(path, { ...init, headers }, bindings);
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return res;
    };
    const analyze = (body: unknown, headers: Record<string, string> = {}) =>
      call('/api/seo/analyze', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
    return { call, analyze, cookie: () => cookie };
  };

  return { network, browser, ...browser() };
}

const titles = async (res: Response) => (await res.json<Array<{ title: string }>>()).map((e) => e.title);

describe('POST /api/seo/analyze — input validation', () => {
  it('returns 400 when url is missing', async () => {
    const res = await setup().analyze({});
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'URL is required' });
  });

  it('returns 400 when the body is not JSON', async () => {
    const res = await setup().analyze('url=https://example.com');
    expect(res.status).toBe(400);
  });

  it('returns 400 for a URL without a valid protocol', async () => {
    const res = await setup().analyze({ url: 'not-a-url' });
    expect(res.status).toBe(400);
    expect((await res.json<{ error: string }>()).error).toMatch(/invalid url/i);
  });

  it('returns 400 for ftp://', async () => {
    expect((await setup().analyze({ url: 'ftp://example.com' })).status).toBe(400);
  });

  it('returns 400 for a very long URL', async () => {
    expect((await setup().analyze({ url: `https://example.com/${'a'.repeat(3000)}` })).status).toBe(400);
  });
});

describe('POST /api/seo/analyze — SSRF protection', () => {
  it.each([
    'http://localhost/secret',
    'http://localhost:3000',
    'http://127.0.0.1',
    'http://10.0.0.1',
    'http://192.168.1.1',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://0x7f000001/',
  ])('blocks %s with 403 and makes no outbound request', async (url) => {
    const { analyze, network } = setup();
    const res = await analyze({ url });
    expect(res.status).toBe(403);
    expect((await res.json<{ error: string }>()).error).toMatch(/private/i);
    expect(network).not.toHaveBeenCalled();
  });

  it('blocks a public URL that redirects to the metadata service', async () => {
    const { analyze, network } = setup({
      'https://example.com/': () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }),
    });
    const res = await analyze({ url: 'https://example.com/' });
    expect(res.status).toBe(403);
    expect(pageRequests(network)).toEqual(['https://example.com/']);
  });
});

describe('POST /api/seo/analyze — success and persistence', () => {
  it('returns the analysis with a server-side score and stores it', async () => {
    const { analyze, call } = setup();
    const res = await analyze({ url: 'https://example.com/' });
    expect(res.status).toBe(200);
    const body = await res.json<Record<string, unknown>>();

    expect(body).toMatchObject({
      url: 'https://example.com/',
      title: 'Example Domain - A Test Page With A Good Title',
      metaDescription: 'Short',
      h1: ['Example'],
      h2: ['Part'],
      imageCount: 1,
      imagesWithoutAlt: 1,
      score: 85, // everything except the meta description length (15)
      previousScore: null,
    });
    expect(body._id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(body.analyzedAt as string).toISOString()).toBe(body.analyzedAt);
    expect(body.scoreBreakdown).toHaveLength(7);

    const byId = await call(`/api/seo/history/${body._id}`);
    expect(byId.status).toBe(200);
    const { previousScore, ...stored } = body;
    expect(await byId.json()).toEqual(stored);
  });

  it('reports the previous score of the same URL on the next run', async () => {
    let title = 'Short';
    const { analyze } = setup({ 'https://example.com/': () => html(`<title>${title}</title>`) });

    const first = await (await analyze({ url: 'https://example.com/' })).json<{ score: number; previousScore: null }>();
    title = 'A much better title that is long enough';
    const second = await (await analyze({ url: 'https://example.com/' })).json<{ score: number; previousScore: number }>();

    expect(first.previousScore).toBeNull();
    expect(first.score).toBe(10);
    expect(second.score).toBe(25);
    expect(second.previousScore).toBe(10);
  });

  it('does not mix up previous scores of different URLs', async () => {
    const { analyze } = setup({
      'https://example.com/': () => html('<title>A</title>'),
      'https://example.com/other': () => html('<title>B</title>'),
    });
    await analyze({ url: 'https://example.com/' });
    const other = await (await analyze({ url: 'https://example.com/other' })).json<{ previousScore: number | null }>();
    expect(other.previousScore).toBeNull();
  });
});

describe('POST /api/seo/analyze — upstream errors', () => {
  it('returns 400 when the site cannot be reached', async () => {
    const res = await setup({}).analyze({ url: 'https://example.com/' });
    expect(res.status).toBe(400);
    expect((await res.json<{ error: string }>()).error).toMatch(/could not reach/i);
  });

  it('returns 400 when the name does not resolve', async () => {
    const res = await setup().analyze({ url: 'https://no-such-domain.example/' });
    expect(res.status).toBe(400);
  });

  it('returns 502 when the site answers with an error status', async () => {
    const res = await setup({ 'https://example.com/': () => new Response('down', { status: 503 }) }).analyze({
      url: 'https://example.com/',
    });
    expect(res.status).toBe(502);
  });

  it('returns 415 for non-HTML responses', async () => {
    const res = await setup({ 'https://example.com/': () => Response.json({ hello: 'world' }) }).analyze({
      url: 'https://example.com/',
    });
    expect(res.status).toBe(415);
  });

  it('returns 500 with a generic message for unexpected errors', async () => {
    const { call } = setup();
    const brokenDb = { ...env, DB: { prepare: () => { throw new Error('D1 is down'); } } };
    const res = await call(
      '/api/seo/analyze',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://example.com/' }) },
      brokenDb,
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to analyze URL' });
  });
});

describe('history endpoints', () => {
  it('lists analyses newest first', async () => {
    const { analyze, call } = setup({
      'https://example.com/': () => html('<title>one</title>'),
      'https://example.com/2': () => html('<title>two</title>'),
    });
    await analyze({ url: 'https://example.com/' });
    await analyze({ url: 'https://example.com/2' });

    const list = await (await call('/api/seo/history')).json<Array<{ url: string; title: string }>>();
    expect(list.map((e) => e.title)).toEqual(['two', 'one']);
  });

  it('returns 404 for an unknown id', async () => {
    const res = await setup().call('/api/seo/history/does-not-exist');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Analysis not found' });
  });

  it('deletes one analysis, then all', async () => {
    const { analyze, call } = setup();
    const a = await (await analyze({ url: 'https://example.com/' })).json<{ _id: string }>();
    await analyze({ url: 'https://example.com/' });

    expect((await call(`/api/seo/history/${a._id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await call(`/api/seo/history/${a._id}`, { method: 'DELETE' })).status).toBe(404);
    expect(await (await call('/api/seo/history')).json()).toHaveLength(1);

    expect(await (await call('/api/seo/history', { method: 'DELETE' })).json()).toEqual({ message: 'All analyses deleted' });
    expect(await (await call('/api/seo/history')).json()).toEqual([]);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await setup().call('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });
});

describe('history is private to each browser', () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const twoSites = {
    'https://example.com/': () => html('<title>alice</title>'),
    'https://example.com/b': () => html('<title>bob</title>'),
  };

  it('gives a new browser an HttpOnly visitor cookie once', async () => {
    const { call } = setup();
    const first = await call('/api/seo/history');
    const cookie = first.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^seo_visitor=[0-9a-f-]{36}; /);
    expect(UUID.test(cookie.slice('seo_visitor='.length, cookie.indexOf(';')))).toBe(true);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/api');
    expect(cookie).toMatch(/Max-Age=\d+/);

    const second = await call('/api/seo/history');
    expect(second.headers.get('set-cookie')).toBeNull();
  });

  it('replaces a visitor cookie that is not a random id', async () => {
    const res = await setup().call('/api/seo/history', { headers: { cookie: 'seo_visitor=alice' } });
    expect(res.headers.get('set-cookie')).toMatch(/^seo_visitor=[0-9a-f-]{36}; /);
  });

  it('lists only the analyses made in this browser', async () => {
    const { browser } = setup(twoSites);
    const alice = browser();
    const bob = browser();
    await alice.analyze({ url: 'https://example.com/' });
    await bob.analyze({ url: 'https://example.com/b' });

    expect(await titles(await alice.call('/api/seo/history'))).toEqual(['alice']);
    expect(await titles(await bob.call('/api/seo/history'))).toEqual(['bob']);
    expect(await titles(await browser().call('/api/seo/history'))).toEqual([]);
  });

  it("does not report another browser's previous score", async () => {
    const { browser } = setup(twoSites);
    await browser().analyze({ url: 'https://example.com/' });
    const res = await browser().analyze({ url: 'https://example.com/' });
    expect((await res.json<{ previousScore: number | null }>()).previousScore).toBeNull();
  });

  it('opens a report from any browser with its link, so sharing works', async () => {
    const { browser } = setup();
    const report = await (await browser().analyze({ url: 'https://example.com/' })).json<{ _id: string }>();
    const res = await browser().call(`/api/seo/history/${report._id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ _id: report._id, url: 'https://example.com/' });
  });

  it("cannot delete another browser's analysis", async () => {
    const { browser } = setup();
    const alice = browser();
    const report = await (await alice.analyze({ url: 'https://example.com/' })).json<{ _id: string }>();

    expect((await browser().call(`/api/seo/history/${report._id}`, { method: 'DELETE' })).status).toBe(404);
    expect(await (await alice.call('/api/seo/history')).json()).toHaveLength(1);
  });

  it("clear all removes only this browser's history", async () => {
    const { browser } = setup(twoSites);
    const alice = browser();
    const bob = browser();
    await alice.analyze({ url: 'https://example.com/' });
    await bob.analyze({ url: 'https://example.com/b' });

    expect((await alice.call('/api/seo/history', { method: 'DELETE' })).status).toBe(200);
    expect(await titles(await alice.call('/api/seo/history'))).toEqual([]);
    expect(await titles(await bob.call('/api/seo/history'))).toEqual(['bob']);
  });

  it('stores a hash of the cookie, never the cookie itself', async () => {
    const alice = setup().browser();
    await alice.analyze({ url: 'https://example.com/' });
    const token = alice.cookie()!.split('=')[1];

    const { results } = await env.DB.prepare('SELECT visitor_hash FROM analyses').all<{ visitor_hash: string }>();
    expect(results).toHaveLength(1);
    expect(results[0].visitor_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(results[0].visitor_hash).not.toContain(token);
  });
});

describe('rate limiting', () => {
  it('returns 429 after 10 analyses per minute from one client', async () => {
    const { analyze } = setup();
    const sameClient = { 'cf-connecting-ip': '203.0.113.77' };
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await analyze({ url: 'https://example.com/' }, sameClient)).status);

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
    expect(statuses[10]).toBe(429);
  });

  it('skips limiting when the binding is not configured', async () => {
    const { call } = setup();
    const { RATE_LIMITER: _removed, ...noLimiter } = env;
    const send = () =>
      call(
        '/api/seo/analyze',
        { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.78' }, body: '{}' },
        noLimiter,
      );
    for (let i = 0; i < 12; i++) expect((await send()).status).toBe(400);
  });
});
