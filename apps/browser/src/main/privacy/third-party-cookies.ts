import type { Session } from 'electron';
import { getDomain } from 'tldts';
import { withColorSchemeHint } from './color-scheme-hint.js';
import { HEADER_STAGE, setSendStage } from './header-stages.js';
import { signInRequestHeaders } from './sign-in-headers.js';

export function siteOf(url: string, domains?: Map<string, string>): string | null {
  try {
    const { protocol, hostname } = new URL(url);
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(protocol) || hostname === '') return null;
    const cached = domains?.get(hostname);
    if (cached !== undefined) return cached;
    const site = getDomain(hostname, { allowPrivateDomains: true }) ?? hostname;
    if (domains) {
      if (domains.size >= 256) domains.delete(domains.keys().next().value!);
      domains.set(hostname, site);
    }
    return site;
  } catch {
    return null;
  }
}

export function headerValues(headers: Record<string, string | string[]> | undefined, name: string): string[] {
  const values: string[] = [];
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === name) values.push(...(Array.isArray(value) ? value : [value]));
  }
  return values;
}

export function requestCookieNames(header: string): string[] {
  return header
    .split(';')
    .map((pair) => pair.split('=')[0].trim())
    .filter(Boolean);
}

export function responseCookieNames(setCookies: readonly string[]): string[] {
  return setCookies.map((cookie) => cookie.split(';')[0].split('=')[0].trim()).filter(Boolean);
}

const blocking = new WeakSet<Session>();

export function setThirdPartyCookieBlocking(
  session: Session,
  enabled: boolean,
  allowed: (url: string) => boolean = () => false,
  darkColors: () => boolean = () => false,
): void {
  if (blocking.has(session) === enabled) return;
  const { webRequest } = session;
  if (!enabled) {
    blocking.delete(session);
    setSendStage(session, HEADER_STAGE.cookies, null);
    webRequest.onCompleted(null);
    webRequest.onErrorOccurred(null);
    return;
  }
  blocking.add(session);
  const existing = new Map<number, Set<string>>();
  const domains = new Map<string, string>();
  const pages = new WeakMap<Electron.WebContents, { url: string; site: string | null }>();
  const pageOf = (details: { webContents?: Electron.WebContents | null }) => {
    const contents = details.webContents;
    if (!contents || contents.isDestroyed()) return null;
    const url = contents.getURL();
    if (!url) return null;
    let page = pages.get(contents);
    if (page?.url !== url) {
      page = { url, site: siteOf(url, domains) };
      pages.set(contents, page);
    }
    return page;
  };

  setSendStage(session, HEADER_STAGE.cookies, (details, headers) => {
    existing.delete(details.id);
    const page = details.resourceType === 'mainFrame' ? null : pageOf(details);
    const request = page ? siteOf(details.url, domains) : null;
    const signIn = signInRequestHeaders(details.url, headers, process.platform);
    const isDocument = details.resourceType === 'mainFrame' || details.resourceType === 'subFrame';
    const rewritten = signIn ?? (isDocument ? withColorSchemeHint(headers, darkColors()) : null);
    // Chrome treats extension pages as first-party for their host permissions; Claude's panel checks claude.ai this way.
    // shortcut: every extension page is exempt, not only hosts it has permission for; check host access if one abuses it.
    const extensionPage = page?.url.startsWith('chrome-extension:') ?? false;
    if (!page || extensionPage || allowed(page.url) || request === null || request === page.site) return rewritten;
    const requestHeaders = { ...(rewritten ?? headers) };
    const sent = new Set<string>();
    for (const key of Object.keys(requestHeaders)) {
      if (key.toLowerCase() !== 'cookie') continue;
      for (const name of requestCookieNames(requestHeaders[key])) sent.add(name);
      delete requestHeaders[key];
    }
    existing.set(details.id, sent);
    return requestHeaders;
  });
  webRequest.onCompleted((details) => {
    const sent = existing.get(details.id);
    existing.delete(details.id);
    if (!sent) return;
    for (const name of responseCookieNames(headerValues(details.responseHeaders, 'set-cookie'))) {
      if (!sent.has(name)) void session.cookies.remove(details.url, name);
    }
  });
  webRequest.onErrorOccurred((details) => existing.delete(details.id));
}
