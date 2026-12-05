/**
 * IP literal parsing and private/reserved range checks.
 *
 * Used for IP-literal hostnames in user URLs and for the A/AAAA answers we get
 * from DNS. Anything that is not a well-formed public unicast address counts as
 * not public (fail closed).
 */

/** Parses strict dotted-decimal IPv4 ("1.2.3.4"). The WHATWG URL parser already
 * turns decimal, hex and octal forms into this shape. */
export function parseIPv4(input: string): number[] | null {
  const parts = input.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : Number.NaN));
  return octets.every((o) => o >= 0 && o <= 255) ? octets : null;
}

/** Parses an IPv6 address (no brackets, no zone id) into 16 bytes. */
export function parseIPv6(input: string): Uint8Array | null {
  if (!input.includes(':') || input.includes('%')) return null;

  let text = input;
  let embeddedV4: number[] | null = null;
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    embeddedV4 = parseIPv4(tail);
    if (!embeddedV4) return null;
    text = `${text.slice(0, lastColon + 1)}0:0`;
  }

  const halves = text.split('::');
  if (halves.length > 2) return null;
  const split = (part: string) => (part === '' ? [] : part.split(':'));
  const head = split(halves[0]);
  const tailGroups = halves.length === 2 ? split(halves[1]) : [];

  let groups: string[];
  if (halves.length === 1) {
    if (head.length !== 8) return null;
    groups = head;
  } else {
    const missing = 8 - head.length - tailGroups.length;
    if (missing < 1) return null;
    groups = [...head, ...Array<string>(missing).fill('0'), ...tailGroups];
  }

  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{1,4}$/i.test(groups[i])) return null;
    const value = parseInt(groups[i], 16);
    bytes[i * 2] = value >> 8;
    bytes[i * 2 + 1] = value & 0xff;
  }
  if (embeddedV4) bytes.set(embeddedV4, 12);
  return bytes;
}

// [network, prefix length]
const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata (169.254.169.254)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 3], // multicast (224/4) + reserved (240/4) + broadcast
];

const toUint32 = (o: number[]) => ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;

const BLOCKED_V4_RANGES = BLOCKED_V4.map(([network, prefix]) => {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return { base: toUint32(parseIPv4(network)!), mask };
});

function isPublicIPv4(octets: number[]): boolean {
  const ip = toUint32(octets);
  return !BLOCKED_V4_RANGES.some(({ base, mask }) => (ip & mask) >>> 0 === base);
}

function isPublicIPv6(b: Uint8Array): boolean {
  const zeros = (from: number, to: number) => b.subarray(from, to).every((x) => x === 0);
  const embeddedV4 = (offset: number) => Array.from(b.subarray(offset, offset + 4));

  if (zeros(0, 12)) return false; // ::, ::1 and deprecated IPv4-compatible ::a.b.c.d
  if (zeros(0, 10) && b[10] === 0xff && b[11] === 0xff) return false; // IPv4-mapped ::ffff:0:0/96
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) {
    // NAT64 64:ff9b::/96 is public only if the embedded IPv4 is; 64:ff9b:1::/48 is local-use.
    return zeros(4, 12) && isPublicIPv4(embeddedV4(12));
  }
  if (b[0] === 0x01 && b[1] === 0x00 && zeros(2, 8)) return false; // discard 100::/64
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return false; // Teredo 2001::/32
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return false; // docs 2001:db8::/32
  if (b[0] === 0x20 && b[1] === 0x02) return isPublicIPv4(embeddedV4(2)); // 6to4 2002::/16
  if ((b[0] & 0xfe) === 0xfc) return false; // unique local fc00::/7
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return false; // link-local fe80::/10
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return false; // site-local fec0::/10 (deprecated)
  if (b[0] === 0xff) return false; // multicast ff00::/8
  return true;
}

const stripBrackets = (host: string) =>
  host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;

/** True if `host` is an IPv4 or IPv6 literal (brackets allowed). */
export function isIpLiteral(host: string): boolean {
  const bare = stripBrackets(host);
  return parseIPv4(bare) !== null || parseIPv6(bare) !== null;
}

/** True only for a well-formed, public, unicast IP address. */
export function isPublicIp(address: string): boolean {
  const bare = stripBrackets(address);
  const v4 = parseIPv4(bare);
  if (v4) return isPublicIPv4(v4);
  const v6 = parseIPv6(bare);
  if (v6) return isPublicIPv6(v6);
  return false;
}
