import { BLOCKED_ADDRESS_MESSAGE, HttpError, INVALID_URL_MESSAGE } from '../errors';
import { isIpLiteral, isPublicIp } from './ip';

const BLOCKED_NAME_SUFFIXES = ['.localhost', '.local', '.internal'];

/** Lower-cased hostname without IPv6 brackets or trailing dots ("localhost." == "localhost"). */
export function normalizedHost(url: URL): string {
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

/**
 * Static checks on a URL we are about to fetch (no network access).
 * Throws HttpError(400) for malformed input and HttpError(403) for internal targets.
 * DNS resolution is checked separately, because it needs the network.
 */
export function assertSafeUrl(input: string | URL): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new HttpError(400, INVALID_URL_MESSAGE);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, INVALID_URL_MESSAGE);
  }
  if (url.username || url.password) {
    throw new HttpError(400, 'URLs with a username or password are not allowed.');
  }

  const host = normalizedHost(url);
  if (!host) throw new HttpError(400, INVALID_URL_MESSAGE);

  if (host === 'localhost' || BLOCKED_NAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new HttpError(403, BLOCKED_ADDRESS_MESSAGE);
  }
  if (isIpLiteral(host) && !isPublicIp(host)) {
    throw new HttpError(403, BLOCKED_ADDRESS_MESSAGE);
  }
  return url;
}
