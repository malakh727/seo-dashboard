import { exports } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeNetwork, html } from './helpers/fake-network';

// End-to-end through the real Worker entry point. The Worker runs in the same
// isolate as the test, so stubbing the global fetch fakes its outbound network.
describe('Worker entry (default export)', () => {
  afterEach(() => vi.restoreAllMocks());

  const post = (url: string) =>
    exports.default.fetch('https://seo.example/api/seo/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.200' },
      body: JSON.stringify({ url }),
    });

  it('analyzes a page using the global fetch for DoH and the page request', async () => {
    const network = fakeNetwork({
      dns: { 'example.com': ['93.184.215.14'] },
      pages: { 'https://example.com/': () => html('<title>Example Domain</title><h1>Example</h1>') },
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => network(String(input), init));

    const res = await post('https://example.com/');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: 'Example Domain', score: 40, previousScore: null });

    // Over HTTPS the visitor cookie is also Secure. The same browser sees its analysis.
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/^seo_visitor=[0-9a-f-]{36}; /);
    expect(setCookie).toContain('Secure');

    const cookie = setCookie.split(';')[0];
    const history = await exports.default.fetch('https://seo.example/api/seo/history', { headers: { cookie } });
    expect(await history.json()).toHaveLength(1);
  });

  it('rejects the cloud metadata address without touching the network', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const res = await post('http://169.254.169.254/');
    expect(res.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
  });
});
