import { BLOCKED_ADDRESS_MESSAGE, HttpError } from '../errors';
import { isPublicIp } from './ip';

export const DOH_ENDPOINT = 'https://cloudflare-dns.com/dns-query';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface DohResponse {
  Status: number;
  Answer?: Array<{ name: string; type: number; data: string }>;
}

const RECORD_TYPES = { A: 1, AAAA: 28 } as const;

async function query(
  hostname: string,
  type: keyof typeof RECORD_TYPES,
  fetchFn: FetchFn,
  signal?: AbortSignal,
): Promise<string[]> {
  const url = `${DOH_ENDPOINT}?name=${encodeURIComponent(hostname)}&type=${type}`;
  let body: DohResponse;
  try {
    const res = await fetchFn(url, { headers: { accept: 'application/dns-json' }, signal });
    if (!res.ok) throw new Error(`DoH HTTP ${res.status}`);
    body = await res.json();
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new HttpError(502, 'DNS lookup failed. Please try again.');
  }
  // Status 0 = NOERROR. NXDOMAIN, SERVFAIL etc. mean "no usable address".
  if (body.Status !== 0) return [];
  // The resolver follows CNAME chains; keep only the final address records.
  return (body.Answer ?? []).filter((a) => a.type === RECORD_TYPES[type]).map((a) => a.data);
}

/**
 * Resolves `hostname` over DNS-over-HTTPS (A and AAAA) and throws unless it
 * resolves and every address is public. Returns the addresses.
 */
export async function assertResolvesToPublicIps(
  hostname: string,
  fetchFn: FetchFn,
  signal?: AbortSignal,
): Promise<string[]> {
  const [v4, v6] = await Promise.all([
    query(hostname, 'A', fetchFn, signal),
    query(hostname, 'AAAA', fetchFn, signal),
  ]);
  const addresses = [...v4, ...v6];
  if (addresses.length === 0) {
    throw new HttpError(400, `Could not resolve ${hostname}. Please check the URL.`);
  }
  if (addresses.some((ip) => !isPublicIp(ip))) {
    throw new HttpError(403, BLOCKED_ADDRESS_MESSAGE);
  }
  return addresses;
}
