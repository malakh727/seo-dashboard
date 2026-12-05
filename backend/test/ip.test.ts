import { describe, expect, it } from 'vitest';
import { isIpLiteral, isPublicIp, parseIPv4, parseIPv6 } from '../src/security/ip';

describe('isPublicIp — IPv4', () => {
  it.each([
    ['0.0.0.0', '0/8'],
    ['0.255.255.255', '0/8'],
    ['10.0.0.1', '10/8'],
    ['10.255.255.255', '10/8'],
    ['100.64.0.1', '100.64/10'],
    ['100.127.255.255', '100.64/10'],
    ['127.0.0.1', '127/8'],
    ['127.255.255.254', '127/8'],
    ['169.254.169.254', '169.254/16 (cloud metadata)'],
    ['172.16.0.1', '172.16/12'],
    ['172.31.255.255', '172.16/12'],
    ['192.168.1.1', '192.168/16'],
    ['198.18.0.1', '198.18/15'],
    ['198.19.255.255', '198.18/15'],
    ['224.0.0.1', 'multicast'],
    ['239.255.255.250', 'multicast'],
    ['240.0.0.1', 'reserved'],
    ['255.255.255.255', 'broadcast'],
    ['192.0.2.1', 'TEST-NET-1'],
  ])('rejects %s (%s)', (ip) => {
    expect(isPublicIp(ip)).toBe(false);
  });

  it.each([
    '1.1.1.1',
    '8.8.8.8',
    '93.184.215.14',
    '172.15.255.255', // just below 172.16/12
    '172.32.0.0', // just above 172.16/12
    '100.63.255.255', // just below 100.64/10
    '100.128.0.0', // just above 100.64/10
    '198.17.255.255',
    '198.20.0.0',
    '223.255.255.255', // last address below 224/4
    '11.0.0.0',
    '126.255.255.255',
    '128.0.0.0',
  ])('accepts %s', (ip) => {
    expect(isPublicIp(ip)).toBe(true);
  });
});

describe('isPublicIp — IPv6', () => {
  it.each([
    ['::', 'unspecified'],
    ['::1', 'loopback'],
    ['[::1]', 'bracketed loopback'],
    ['0:0:0:0:0:0:0:1', 'loopback, long form'],
    ['::ffff:127.0.0.1', 'IPv4-mapped loopback'],
    ['::ffff:7f00:1', 'IPv4-mapped loopback, hex (as the URL parser writes it)'],
    ['::ffff:a9fe:a9fe', 'IPv4-mapped 169.254.169.254'],
    ['::ffff:8.8.8.8', 'any IPv4-mapped address'],
    ['::127.0.0.1', 'IPv4-compatible (deprecated)'],
    ['fc00::1', 'unique local fc00::/7'],
    ['fd12:3456:789a::1', 'unique local fd00::/8'],
    ['fe80::1', 'link-local'],
    ['febf:ffff::1', 'link-local upper edge'],
    ['fec0::1', 'site-local'],
    ['ff02::1', 'multicast'],
    ['64:ff9b::a00:1', 'NAT64 of 10.0.0.1'],
    ['2002:7f00:1::', '6to4 of 127.0.0.1'],
    ['2001:db8::1', 'documentation'],
    ['2001:0:4136:e378::1', 'Teredo'],
    ['fe80::1%eth0', 'zone id'],
  ])('rejects %s (%s)', (ip) => {
    expect(isPublicIp(ip)).toBe(false);
  });

  it.each(['2606:4700:4700::1111', '2a00:1450:4001:82b::200e', '[2606:4700::6810:84e5]', '64:ff9b::808:808', '2002:808:808::'])(
    'accepts %s',
    (ip) => {
      expect(isPublicIp(ip)).toBe(true);
    },
  );
});

describe('isPublicIp — not an IP', () => {
  it.each(['example.com', '', '1.2.3', '1.2.3.4.5', '256.1.1.1', '1.2.3.-1', ':::1', '1::2::3', 'gggg::1', '1:2:3:4:5:6:7:8:9'])(
    'treats %j as not public',
    (value) => {
      expect(isPublicIp(value)).toBe(false);
    },
  );
});

describe('parsers', () => {
  it('parses dotted IPv4 only', () => {
    expect(parseIPv4('192.168.0.1')).toEqual([192, 168, 0, 1]);
    expect(parseIPv4('0x7f.0.0.1')).toBeNull();
    expect(parseIPv4('2130706433')).toBeNull();
  });

  it('parses compressed IPv6 and embedded IPv4', () => {
    expect(Array.from(parseIPv6('::1')!)).toEqual([...Array(15).fill(0), 1]);
    expect(Array.from(parseIPv6('::ffff:1.2.3.4')!)).toEqual([...Array(10).fill(0), 0xff, 0xff, 1, 2, 3, 4]);
    expect(Array.from(parseIPv6('1::')!)).toEqual([0, 1, ...Array(14).fill(0)]);
    expect(parseIPv6('1:2:3:4:5:6:7::8')).toBeNull(); // "::" must replace at least one group
  });

  it('detects IP literals', () => {
    expect(isIpLiteral('10.0.0.1')).toBe(true);
    expect(isIpLiteral('[::1]')).toBe(true);
    expect(isIpLiteral('example.com')).toBe(false);
  });
});
