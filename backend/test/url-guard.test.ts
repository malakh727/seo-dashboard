import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors';
import { assertSafeUrl } from '../src/security/url-guard';

function statusOf(input: string): number | 'ok' {
  try {
    assertSafeUrl(input);
    return 'ok';
  } catch (err) {
    if (err instanceof HttpError) return err.status;
    throw err;
  }
}

describe('assertSafeUrl — scheme and syntax', () => {
  it.each(['not-a-url', '', 'example.com', 'ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'ws://example.com'])(
    'rejects %j with 400',
    (input) => {
      expect(statusOf(input)).toBe(400);
    },
  );

  it.each(['https://user:pass@example.com/', 'http://user@example.com/', 'http://:secret@example.com/'])(
    'rejects credentials in %s with 400',
    (input) => {
      expect(statusOf(input)).toBe(400);
    },
  );

  it.each(['https://example.com', 'http://example.com:8080/path?q=1#x', 'https://xn--bcher-kva.example/', 'http://93.184.215.14/', 'http://[2606:4700:4700::1111]/'])(
    'accepts %s',
    (input) => {
      expect(statusOf(input)).toBe('ok');
    },
  );
});

describe('assertSafeUrl — internal names', () => {
  it.each([
    'http://localhost/',
    'http://localhost:3000',
    'http://LOCALHOST/',
    'http://localhost./',
    'http://api.localhost/',
    'http://printer.local/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://foo.internal./',
  ])('rejects %s with 403', (input) => {
    expect(statusOf(input)).toBe(403);
  });

  it('does not over-match look-alike public names', () => {
    expect(statusOf('https://localhost.example.com/')).toBe('ok');
    expect(statusOf('https://notlocal/')).toBe('ok'); // single label: left to DNS, which will not resolve it
    expect(statusOf('https://internal.example.org/')).toBe('ok');
  });
});

describe('assertSafeUrl — IP literals', () => {
  it.each([
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/',
    'http://172.16.5.4/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://198.18.0.1/',
    'http://0.0.0.0/',
    'http://224.0.0.1/',
    'http://[::1]/',
    'http://[::]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
  ])('rejects %s with 403', (input) => {
    expect(statusOf(input)).toBe(403);
  });

  // The WHATWG URL parser rewrites these to dotted-decimal before we see them.
  it.each([
    ['http://2130706433/', '127.0.0.1'],
    ['http://0x7f000001/', '127.0.0.1'],
    ['http://0x7f.0.0.1/', '127.0.0.1'],
    ['http://0177.0.0.1/', '127.0.0.1'],
    ['http://127.1/', '127.0.0.1'],
    ['http://0/', '0.0.0.0'],
    ['http://2852039166/', '169.254.169.254'],
    ['http://0xA9FEA9FE/', '169.254.169.254'],
    ['http://169.254.169.254./', '169.254.169.254'],
  ])('normalizes %s to %s and rejects it', (input, normalized) => {
    expect(new URL(input).hostname).toBe(normalized);
    expect(statusOf(input)).toBe(403);
  });

  it('sees IPv4-mapped IPv6 in the hex form the URL parser produces', () => {
    expect(new URL('http://[::ffff:127.0.0.1]/').hostname).toBe('[::ffff:7f00:1]');
    expect(statusOf('http://[::ffff:7f00:1]/')).toBe(403);
  });
});
