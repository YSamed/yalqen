import { setTimeout as delay } from 'node:timers/promises';
import { net, type AuthInfo } from 'electron';

export type BrowserFetch = (url: string, init?: RequestInit) => Promise<Response>;

type ProxyLogin = (info: AuthInfo) => Promise<{ username: string; password: string } | null>;

// Node's fetch drops a silent server after 5 minutes. Chromium does not, and the ad blocker's lists set no limit.
const TIMEOUT_MS = 5 * 60_000;
const PROXY_LOGIN_REQUIRED = 407;
const PROXY_LOGIN_TIMEOUT_MS = 15_000;
const PROXY_RETRY_MS = 5000;

let proxyLogin: ProxyLogin = async () => null;
let loggingIn: Promise<void> | null = null;

export function onProxyLogin(login: ProxyLogin): void {
  proxyLogin = login;
}

export function answerProxyLogin(info: AuthInfo, callback: (username?: string, password?: string) => void): void {
  if (!info.isProxy) {
    callback();
    return;
  }
  void proxyLogin(info).then((answer) => (answer ? callback(answer.username, answer.password) : callback()));
}

/**
 * net.fetch() cannot answer a proxy that asks for a password, and only pages reach the app's login event. Answering it
 * once on a plain request is enough: Chromium then sends the password with every later request of the session.
 */
const fetchLoggedIn: BrowserFetch = async (url, init) => {
  const response = await net.fetch(url, init);
  if (response.status !== PROXY_LOGIN_REQUIRED) return response;
  loggingIn ??= logInToProxy(url).finally(() => (loggingIn = null));
  await loggingIn;
  return net.fetch(url, init);
};

/** At launch Proton VPN points to a dead proxy until it knows its next server, so the first refusal is not final. */
export const appFetch: BrowserFetch = async (url, init) => {
  try {
    return await fetchLoggedIn(url, init);
  } catch (error) {
    if (!String(error).includes('ERR_PROXY_CONNECTION_FAILED')) throw error;
    await delay(PROXY_RETRY_MS, undefined, { signal: init?.signal ?? undefined });
    return fetchLoggedIn(url, init);
  }
};

function logInToProxy(url: string): Promise<void> {
  return new Promise((resolve) => {
    const request = net.request({ url, method: 'HEAD', credentials: 'omit' });
    request.on('login', answerProxyLogin);
    request.on('response', () => resolve());
    request.on('error', () => resolve());
    // Some sites never answer a HEAD request, and the other requests wait for this one.
    setTimeout(resolve, PROXY_LOGIN_TIMEOUT_MS).unref();
    request.end();
  });
}

/**
 * For the browser's own downloads: unlike Node's fetch, it follows the proxy and Secure DNS settings.
 * Callers keep their own copies, so nothing is stored in the HTTP cache.
 */
export const browserFetch: BrowserFetch = (url, init) =>
  appFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), ...init, credentials: 'omit', cache: 'no-store' });
