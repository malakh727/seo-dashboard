import { vi } from 'vitest';
import { DOH_ENDPOINT } from '../../src/security/dns';

export type PageHandler = (init: RequestInit | undefined) => Response | Promise<Response>;

export interface FakeNetworkConfig {
  /** hostname -> addresses (IPv4 and/or IPv6). Missing names are NXDOMAIN. */
  dns?: Record<string, string[]>;
  /** absolute URL (as URL.href) -> response factory. Missing URLs fail like a network error. */
  pages?: Record<string, PageHandler>;
}

export const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });

export const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } });

/**
 * A fetch stand-in that answers DoH JSON queries from `dns` and page requests
 * from `pages`. `fetch.mock.calls` records every request.
 */
export function fakeNetwork(config: FakeNetworkConfig) {
  const dns = config.dns ?? {};
  const pages = config.pages ?? {};

  return vi.fn(async (input: string, init?: RequestInit): Promise<Response> => {
    if (input.startsWith(`${DOH_ENDPOINT}?`)) {
      const params = new URL(input).searchParams;
      const name = params.get('name')!;
      const type = params.get('type');
      const addresses = dns[name];
      if (!addresses) return Response.json({ Status: 3 });
      const Answer = addresses
        .filter((ip) => (type === 'AAAA' ? ip.includes(':') : !ip.includes(':')))
        .map((data) => ({ name, type: type === 'AAAA' ? 28 : 1, TTL: 60, data }));
      return Response.json({ Status: 0, Answer });
    }
    const handler = pages[input];
    if (!handler) throw new TypeError(`Network connection lost (no fake page for ${input})`);
    return handler(init);
  });
}

/** URLs of non-DoH requests, in order. */
export const pageRequests = (fetchMock: ReturnType<typeof fakeNetwork>) =>
  fetchMock.mock.calls.map(([url]) => url).filter((url) => !url.startsWith(DOH_ENDPOINT));

/** Hostnames looked up over DoH, in order (one entry per A/AAAA query). */
export const dnsLookups = (fetchMock: ReturnType<typeof fakeNetwork>) =>
  fetchMock.mock.calls
    .map(([url]) => url)
    .filter((url) => url.startsWith(DOH_ENDPOINT))
    .map((url) => new URL(url).searchParams.get('name'));
