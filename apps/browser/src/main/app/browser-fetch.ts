import { net } from 'electron';

export type BrowserFetch = (url: string, init?: RequestInit) => Promise<Response>;

// Node's fetch drops a silent server after 5 minutes. Chromium does not, and the ad blocker's lists set no limit.
const TIMEOUT_MS = 5 * 60_000;

/**
 * For the browser's own downloads: unlike Node's fetch, it follows the proxy and Secure DNS settings.
 * Callers keep their own copies, so nothing is stored in the HTTP cache.
 */
export const browserFetch: BrowserFetch = (url, init) =>
  net.fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), ...init, credentials: 'omit', cache: 'no-store' });
