import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** An error whose message is safe to show to the user, with the HTTP status to send. */
export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const BLOCKED_ADDRESS_MESSAGE = 'Requests to private or internal addresses are not allowed.';
export const INVALID_URL_MESSAGE = 'Invalid URL. Please include http:// or https://';
export const UNREACHABLE_MESSAGE = 'Could not reach the URL. Please check it is correct and accessible.';
export const TIMEOUT_MESSAGE = 'Request timed out. The URL took too long to respond.';
