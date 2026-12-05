import type { Session } from 'electron';
import { getDomain } from 'tldts';
import { withColorSchemeHint } from './color-scheme-hint.js';
import { HEADER_STAGE, setReceiveStage, setSendStage } from './header-stages.js';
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
    setReceiveStage(session, HEADER_STAGE.cookies, null);
    webRequest.onCompleted(null);
    webRequest.onErrorOccurred(null);
    return;
  }
  blocking.add(session);
  const thirdParty = new Set<number>();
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
    thirdParty.delete(details.id);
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
    for (const key of Object.keys(requestHeaders)) {
      if (key.toLowerCase() === 'cookie') delete requestHeaders[key];
    }
    thirdParty.add(details.id);
    return requestHeaders;
  });
  // Strip Set-Cookie before Chromium stores it: cookies.remove(url, name) afterwards also drops same-named first-party cookies.
  setReceiveStage(session, HEADER_STAGE.cookies, ({ id }, headers) => {
    if (!thirdParty.delete(id)) return null;
    const responseHeaders = { ...headers };
    const setCookies = Object.keys(responseHeaders).filter((key) => key.toLowerCase() === 'set-cookie');
    if (setCookies.length === 0) return null;
    for (const key of setCookies) delete responseHeaders[key];
    return { responseHeaders };
  });
  webRequest.onCompleted((details) => thirdParty.delete(details.id));
  webRequest.onErrorOccurred((details) => thirdParty.delete(details.id));
}
