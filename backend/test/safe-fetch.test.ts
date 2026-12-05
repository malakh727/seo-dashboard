import { describe, expect, it, vi } from 'vitest';
import { fetchHtmlSafely, parseContentType } from '../src/security/safe-fetch';
import { dnsLookups, fakeNetwork, html, pageRequests, redirect } from './helpers/fake-network';

const PUBLIC = { 'example.com': ['93.184.215.14'], 'www.example.com': ['93.184.215.14'], 'other.example': ['203.0.114.1'] };

describe('fetchHtmlSafely — happy path', () => {
  it('validates DNS, fetches with redirect: "manual" and returns the HTML', async () => {
    const fetchMock = fakeNetwork({ dns: PUBLIC, pages: { 'https://example.com/': () => html('<title>Hi</title>') } });

    const page = await fetchHtmlSafely('https://example.com', { fetch: fetchMock });

    expect(page).toEqual({ url: 'https://example.com/', html: '<title>Hi</title>', truncated: false });
    expect(dnsLookups(fetchMock)).toEqual(['example.com', 'example.com']);
    const pageCall = fetchMock.mock.calls.find(([url]) => url === 'https://example.com/')!;
    expect(pageCall[1]?.redirect).toBe('manual');
    expect(pageCall[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('accepts application/xhtml+xml', async () => {
    const fetchMock = fakeNetwork({
      dns: PUBLIC,
      pages: { 'https://example.com/': () => html('<html/>', { 'content-type': 'application/xhtml+xml' }) },
    });
    await expect(fetchHtmlSafely('https://example.com/', { fetch: fetchMock })).resolves.toMatchObject({ html: '<html/>' });
  });

  it('decodes using the charset from Content-Type', async () => {
    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]); // "café" in ISO-8859-1
    const fetchMock = fakeNetwork({
      dns: PUBLIC,
      pages: { 'https://example.com/': () => new Response(latin1, { headers: { 'content-type': 'text/html; charset=ISO-8859-1' } }) },
    });
    const page = await fetchHtmlSafely('https://example.com/', { fetch: fetchMock });
    expect(page.html).toBe('café');
  });

  it('skips DNS for public IP literals', async () => {
    const fetchMock = fakeNetwork({ pages: { 'http://93.184.215.14/': () => html('ok') } });
    await fetchHtmlSafely('http://93.184.215.14/', { fetch: fetchMock });
    expect(dnsLookups(fetchMock)).toEqual([]);
  });
});

describe('fetchHtmlSafely — blocked targets', () => {
  it.each(['http://169.254.169.254/', 'http://localhost:3000', 'http://[::1]/', 'http://2130706433/'])(
    'rejects %s with 403 without any network request',
    async (input) => {
      const fetchMock = fakeNetwork({});
      await expect(fetchHtmlSafely(input, { fetch: fetchMock })).rejects.toMatchObject({ status: 403 });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('rejects a hostname that resolves to a private address before fetching it', async () => {
    const fetchMock = fakeNetwork({ dns: { 'rebind.example': ['127.0.0.1'] } });
    await expect(fetchHtmlSafely('http://rebind.example/', { fetch: fetchMock })).rejects.toMatchObject({ status: 403 });
    expect(pageRequests(fetchMock)).toEqual([]);
  });

  it('rejects a redirect to a private IP literal and never requests it', async () => {
    const fetchMock = fakeNetwork({
      dns: PUBLIC,
      pages: { 'https://example.com/': () => redirect('http://169.254.169.254/latest/meta-data/') },
    });
    await expect(fetchHtmlSafely('https://example.com/', { fetch: fetchMock })).rejects.toMatchObject({ status: 403 });
    expect(pageRequests(fetchMock)).toEqual(['https://example.com/']);
  });

  it('rejects a redirect to a name that resolves privately', async () => {
    const fetchMock = fakeNetwork({
      dns: { ...PUBLIC, 'sneaky.example': ['10.0.0.5'] },
      pages: { 'https://example.com/': () => redirect('https://sneaky.example/admin', 301) },
    });
    await expect(fetchHtmlSafely('https://example.com/', { fetch: fetchMock })).rejects.toMatchObject({ status: 403 });
    expect(pageRequests(fetchMock)).toEqual(['https://example.com/']);
  });

  it.each([
    ['http://localhost/', 403],
    ['http://[::ffff:7f00:1]/', 403],
    ['ftp://example.com/', 400],
    ['https://user:pw@other.example/', 400],
  ])('rejects a redirect to %s with %i', async (location, status) => {
    const fetchMock = fakeNetwork({ dns: PUBLIC, pages: { 'https://example.com/': () => redirect(location) } });
    await expect(fetchHtmlSafely('https://example.com/', { fetch: fetchMock })).rejects.toMatchObject({ status });
  });
});

describe('fetchHtmlSafely — redirects', () => {
  it('follows relative and cross-host redirects, re-checking DNS on every hop', async () => {
    const fetchMock = fakeNetwork({
      dns: PUBLIC,
      pages: {
        'http://example.com/': () => redirect('https://example.com/', 301),
        'https://example.com/': () => redirect('/home', 302),
        'https://example.com/home': () => redirect('https://other.example/final', 307),
        'https://other.example/final': () => html('done'),
      },
    });

    const page = await fetchHtmlSafely('http://example.com/', { fetch: fetchMock });

    expect(page.url).toBe('https://other.example/final');
    expect(page.html).toBe('done');
    expect(pageRequests(fetchMock)).toHaveLength(4);
    expect(dnsLookups(fetchMock).filter((n) => n === 'other.example')).toHaveLength(2); // A + AAAA
    expect(dnsLookups(fetchMock)).toHaveLength(8); // 4 hops x (A + AAAA)
  });

  it('follows exactly 5 redirects', async () => {
    const pages: Record<string, () => Response> = {};
    for (let i = 0; i < 5; i++) pages[`https://example.com/${i}`] = () => redirect(`/${i + 1}`);
    pages['https://example.com/5'] = () => html('end');
    const fetchMock = fakeNetwork({ dns: PUBLIC, pages });

    await expect(fetchHtmlSafely('https://example.com/0', { fetch: fetchMock })).resolves.toMatchObject({ html: 'end' });
  });

  it('refuses a 6th redirect', async () => {
    const pages: Record<string, () => Response> = {};
    for (let i = 0; i < 6; i++) pages[`https://example.com/${i}`] = () => redirect(`/${i + 1}`);
    pages['https://example.com/6'] = () => html('never');
    const fetchMock = fakeNetwork({ dns: PUBLIC, pages });

    const err = await fetchHtmlSafely('https://example.com/0', { fetch: fetchMock }).catch((e) => e);
    expect(err.status).toBe(502);
    expect(err.message).toMatch(/too many redirects/i);
    expect(pageRequests(fetchMock)).toHaveLength(6);
  });

  it('fails on a redirect without a Location header', async () => {
    const fetchMock = fakeNetwork({ dns: PUBLIC, pages: { 'https://example.com/': () => new Response(null, { status: 302 }) } });
    await expect(fetchHtmlSafely('https://example.com/', { fetch: fetchMock })).rejects.toMatchObject({ status: 502 });
  });
});

describe('fetchHtmlSafely — responses we do not parse', () => {
  it('rejects non-HTML content with 415', async () => {
    const fetchMock = fakeNetwork({
      dns: PUBLIC,
      pages: { 'https://example.com/file.pdf': () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }) },
    });
    const err = await fetchHtmlSafely('https://example.com/file.pdf', { fetch: fetchMock }).catch((e) => e);
    expect(err.status).toBe(415);
    expect(err.message).toContain('application/pdf');
  });

  it('rejects a response without Content-Type with 415', async () => {
    const fetchMock = fakeNetwork({
      dns: PUBLIC,
      pages: { 'https://example.com/': () => new Response(new Blob(['<p>x</p>']).stream()) },
    });
    await expect(fetchHtmlSafely('https://example.com/', { fetch: fetchMock })).rejects.toMatchObject({ status: 415 });
  });

  it('reports upstream HTTP errors with 502', async () => {
    const notFound = fakeNetwork({
      dns: PUBLIC,
      pages: { 'https://example.com/missing': () => new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } }) },
    });
    const err = await fetchHtmlSafely('https://example.com/missing', { fetch: notFound }).catch((e) => e);
    expect(err.status).toBe(502);
    expect(err.message).toContain('404');
  });

  it('maps network failures to 400', async () => {
    const fetchMock = fakeNetwork({ dns: PUBLIC, pages: {} });
    const err = await fetchHtmlSafely('https://example.com/', { fetch: fetchMock }).catch((e) => e);
    expect(err.status).toBe(400);
    expect(err.message).toMatch(/could not reach/i);
  });
});

describe('fetchHtmlSafely — size and time limits', () => {
  it('stops reading after maxBytes and cancels the stream', async () => {
    const chunk = new TextEncoder().encode('a'.repeat(64 * 1024));
    let pulls = 0;
    const cancel = vi.fn();
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(chunk);
      },
      cancel,
    });
    const fetchMock = fakeNetwork({
      dns: PUBLIC,
      pages: { 'https://example.com/huge': () => new Response(endless, { headers: { 'content-type': 'text/html' } }) },
    });

    const maxBytes = 2 * 1024 * 1024;
    const page = await fetchHtmlSafely('https://example.com/huge', { fetch: fetchMock, maxBytes });

    expect(page.truncated).toBe(true);
    expect(page.html.length).toBe(maxBytes);
    expect(cancel).toHaveBeenCalled();
    expect(pulls).toBeLessThan(40); // 2 MB / 64 KB = 32 chunks, plus stream look-ahead
  });

  it('uses a 2 MB cap by default', async () => {
    const big = 'b'.repeat(2 * 1024 * 1024 + 10);
    const fetchMock = fakeNetwork({ dns: PUBLIC, pages: { 'https://example.com/': () => html(big) } });
    const page = await fetchHtmlSafely('https://example.com/', { fetch: fetchMock });
    expect(page.truncated).toBe(true);
    expect(page.html.length).toBe(2 * 1024 * 1024);
  });

  it('times out with 408 when the server never answers', async () => {
    const network = fakeNetwork({
      dns: { ...PUBLIC, 'slow.example.com': ['93.184.215.14'] },
      pages: {
        'https://slow.example.com/': (init) =>
          new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))),
      },
    });
    const err = await fetchHtmlSafely('https://slow.example.com/', { fetch: network, timeoutMs: 50 }).catch((e) => e);
    expect(err.status).toBe(408);
    expect(err.message).toMatch(/timed out/i);
  });

  it('times out with 408 when the body stalls', async () => {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<html>'));
      },
    });
    const fetchMock = fakeNetwork({
      dns: PUBLIC,
      pages: { 'https://example.com/': () => new Response(stalled, { headers: { 'content-type': 'text/html' } }) },
    });
    await expect(fetchHtmlSafely('https://example.com/', { fetch: fetchMock, timeoutMs: 50 })).rejects.toMatchObject({
      status: 408,
    });
  });
});

describe('parseContentType', () => {
  it('extracts mime type and charset', () => {
    expect(parseContentType('Text/HTML; Charset="UTF-8"')).toEqual({ mimeType: 'text/html', charset: 'UTF-8' });
    expect(parseContentType('text/html')).toEqual({ mimeType: 'text/html', charset: undefined });
    expect(parseContentType(null)).toEqual({ mimeType: '', charset: undefined });
  });
});
