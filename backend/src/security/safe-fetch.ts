import { HttpError, TIMEOUT_MESSAGE, UNREACHABLE_MESSAGE } from '../errors';
import { assertResolvesToPublicIps, type FetchFn } from './dns';
import { isIpLiteral } from './ip';
import { assertSafeUrl, normalizedHost } from './url-guard';

export interface SafeFetchOptions {
  /** Injected for tests. Defaults to the global fetch. */
  fetch?: FetchFn;
  maxRedirects?: number;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface FetchedPage {
  /** URL of the final response, after redirects. */
  url: string;
  html: string;
  /** True if the body was cut off at `maxBytes`. */
  truncated: boolean;
}

export const DEFAULTS = {
  maxRedirects: 5,
  timeoutMs: 10_000,
  maxBytes: 2 * 1024 * 1024,
} as const;

const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const REQUEST_HEADERS = {
  accept: 'text/html,application/xhtml+xml;q=0.9',
  'user-agent': 'SEO-Dashboard/1.0 (+https://github.com/malakh727/seo-dashboard)',
};

// Called as a plain function: workerd throws "Illegal invocation" if fetch is called as a method.
const globalFetch: FetchFn = (input, init) => fetch(input, init);

/**
 * Fetches an HTML page from a user-supplied URL without letting the request
 * reach private or internal networks.
 *
 * Every hop (the first URL and each redirect target) is checked statically and
 * then resolved over DNS-over-HTTPS; all resolved addresses must be public.
 * Redirects are followed manually (max 5), the whole operation has one
 * deadline, only HTML is accepted, and at most `maxBytes` of the body are read.
 */
export async function fetchHtmlSafely(input: string, options: SafeFetchOptions = {}): Promise<FetchedPage> {
  const fetchFn = options.fetch ?? globalFetch;
  const maxRedirects = options.maxRedirects ?? DEFAULTS.maxRedirects;
  const maxBytes = options.maxBytes ?? DEFAULTS.maxBytes;
  const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULTS.timeoutMs);

  try {
    let url = assertSafeUrl(input);
    for (let redirects = 0; ; redirects++) {
      const host = normalizedHost(url);
      if (!isIpLiteral(host)) await assertResolvesToPublicIps(host, fetchFn, signal);

      let res: Response;
      try {
        res = await fetchFn(url.href, { redirect: 'manual', signal, headers: REQUEST_HEADERS });
      } catch (err) {
        if (signal.aborted) throw err;
        throw new HttpError(400, UNREACHABLE_MESSAGE);
      }

      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers.get('location');
        await res.body?.cancel();
        if (!location) throw new HttpError(502, `The site sent a redirect (HTTP ${res.status}) without a target.`);
        if (redirects >= maxRedirects) throw new HttpError(502, `Too many redirects (more than ${maxRedirects}).`);
        url = assertSafeUrl(resolveLocation(location, url));
        continue;
      }

      if (!res.ok) {
        await res.body?.cancel();
        throw new HttpError(502, `The site responded with HTTP ${res.status}.`);
      }

      const { mimeType, charset } = parseContentType(res.headers.get('content-type'));
      if (!HTML_TYPES.has(mimeType)) {
        await res.body?.cancel();
        throw new HttpError(415, `The URL did not return an HTML page (content type: ${mimeType || 'none'}).`);
      }

      const { bytes, truncated } = await readCapped(res, maxBytes, signal);
      return { url: url.href, html: decode(bytes, charset), truncated };
    }
  } catch (err) {
    if (signal.aborted) throw new HttpError(408, TIMEOUT_MESSAGE);
    throw err;
  }
}

function resolveLocation(location: string, base: URL): URL {
  try {
    return new URL(location, base);
  } catch {
    throw new HttpError(502, 'The site sent a redirect to an invalid URL.');
  }
}

export function parseContentType(header: string | null): { mimeType: string; charset: string | undefined } {
  const [type = '', ...params] = (header ?? '').split(';');
  const charsetParam = params.map((p) => p.trim()).find((p) => p.toLowerCase().startsWith('charset='));
  const charset = charsetParam?.slice('charset='.length).replace(/^["']|["']$/g, '').trim();
  return { mimeType: type.trim().toLowerCase(), charset: charset || undefined };
}

/** Reads the body with a streaming reader and stops after `maxBytes`. */
async function readCapped(
  res: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!res.body) return { bytes: new Uint8Array(), truncated: false };

  const reader = res.body.getReader();
  // Make a pending read() settle when the deadline passes.
  const onAbort = () => void reader.cancel(signal.reason).catch(() => {});
  signal.addEventListener('abort', onAbort, { once: true });

  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw signal.reason;
      if (done) break;
      const room = maxBytes - total;
      if (value.byteLength > room) {
        chunks.push(value.subarray(0, room));
        total += room;
        truncated = true;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, truncated };
}

function decode(bytes: Uint8Array, charset: string | undefined): string {
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes); // unknown charset label
  }
}
