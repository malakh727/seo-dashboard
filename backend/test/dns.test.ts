import { describe, expect, it, vi } from 'vitest';
import { HttpError } from '../src/errors';
import { assertResolvesToPublicIps, DOH_ENDPOINT } from '../src/security/dns';
import { fakeNetwork } from './helpers/fake-network';

describe('assertResolvesToPublicIps', () => {
  it('queries A and AAAA over DoH with the JSON accept header', async () => {
    const fetchMock = fakeNetwork({ dns: { 'example.com': ['93.184.215.14', '2606:2800:21f:cb07:6820:80da:af6b:8b2c'] } });

    const addresses = await assertResolvesToPublicIps('example.com', fetchMock);

    expect(addresses).toEqual(['93.184.215.14', '2606:2800:21f:cb07:6820:80da:af6b:8b2c']);
    const urls = fetchMock.mock.calls.map(([url]) => url).sort();
    expect(urls).toEqual([`${DOH_ENDPOINT}?name=example.com&type=A`, `${DOH_ENDPOINT}?name=example.com&type=AAAA`]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(new Headers(init?.headers).get('accept')).toBe('application/dns-json');
    }
  });

  it.each([
    ['A record in 10/8', ['10.1.2.3']],
    ['loopback', ['127.0.0.1']],
    ['metadata address', ['169.254.169.254']],
    ['private AAAA next to a public A', ['93.184.215.14', 'fd00::1']],
    ['IPv6 loopback only', ['::1']],
  ])('rejects a name that resolves to a %s with 403', async (_label, addresses) => {
    const fetchMock = fakeNetwork({ dns: { 'evil.example': addresses } });
    await expect(assertResolvesToPublicIps('evil.example', fetchMock)).rejects.toMatchObject({ status: 403 });
  });

  it('rejects NXDOMAIN with 400', async () => {
    const fetchMock = fakeNetwork({ dns: {} });
    const err = await assertResolvesToPublicIps('no-such-name.example', fetchMock).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(400);
    expect(err.message).toMatch(/could not resolve/i);
  });

  it('rejects a name with no address records with 400', async () => {
    const fetchMock = fakeNetwork({ dns: { 'mx-only.example': [] } });
    await expect(assertResolvesToPublicIps('mx-only.example', fetchMock)).rejects.toMatchObject({ status: 400 });
  });

  it('ignores CNAME answers and checks the final addresses', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const type = new URL(url).searchParams.get('type');
      return Response.json({
        Status: 0,
        Answer:
          type === 'A'
            ? [
                { name: 'www.example.com', type: 5, data: 'internal.example.net.' },
                { name: 'internal.example.net', type: 1, data: '192.168.0.10' },
              ]
            : [],
      });
    });
    await expect(assertResolvesToPublicIps('www.example.com', fetchMock)).rejects.toMatchObject({ status: 403 });
  });

  it('fails with 502 when the DoH service errors', async () => {
    const fetchMock = vi.fn(async () => new Response('oops', { status: 500 }));
    await expect(assertResolvesToPublicIps('example.com', fetchMock)).rejects.toMatchObject({ status: 502 });
  });

  it('fails with 502 when the DoH request throws', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('network down');
    });
    await expect(assertResolvesToPublicIps('example.com', fetchMock)).rejects.toMatchObject({ status: 502 });
  });
});
