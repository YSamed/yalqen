import { NEW_TAB_URL } from '../../shared/types.js';
import { hostOf } from '../../shared/hosts.js';
import { t } from '../../shared/i18n.js';
import { escapeHtml } from './html.js';

export const ERR_ABORTED = -3;
export const ERR_INTERNET_DISCONNECTED = -106;
const ERR_PROXY_CONNECTION_FAILED = -130;

export interface ErrorText {
  title: string;
  message: string;
}

// The proxy could not be reached, refused the tunnel or asked for a password. Chromium does not retry without it.
const PROXY_ERRORS = new Set([-111, -115, -120, -127, ERR_PROXY_CONNECTION_FAILED, -131, -136, -323]);
// The proxy answered, but it could not open the site. A mistyped address ends here too.
const THROUGH_PROXY_ERRORS = new Set([-111, -120]);

export function isCertificateError(code: number): boolean {
  return code <= -200 && code > -300;
}

export function isProxyError(code: number): boolean {
  return PROXY_ERRORS.has(code);
}

/** Whether nothing got as far as the site, so the error says nothing about it. */
export function neverAsked(code: number): boolean {
  return code === ERR_INTERNET_DISCONNECTED || code === ERR_PROXY_CONNECTION_FAILED;
}

/**
 * Whose proxy failed: the one in Yalqen's setting, one an extension such as a VPN set, or one set on this computer (or a
 * launch flag). The page must not tell the user to change a setting that has nothing to do with it.
 */
export type ProxySource = 'setting' | 'extension' | 'system';

const PROXY_MESSAGES = {
  setting: 'errorPage.proxyMessage',
  extension: 'errorPage.extensionProxyMessage',
  system: 'errorPage.systemProxyMessage',
} as const;

export function describeError(code: number, url: string, source: ProxySource = 'setting'): ErrorText {
  const host = hostOf(url) ?? url;
  if (THROUGH_PROXY_ERRORS.has(code))
    return { title: t('errorPage.unreachableTitle'), message: t('errorPage.throughProxyMessage', { host }) };
  if (PROXY_ERRORS.has(code))
    return {
      title: t('errorPage.proxyTitle'),
      message: t(PROXY_MESSAGES[source], { host }),
    };
  switch (code) {
    case ERR_INTERNET_DISCONNECTED:
      return { title: t('errorPage.noInternetTitle'), message: t('errorPage.noInternetMessage') };
    case -105:
    case -137:
      return { title: t('errorPage.unreachableTitle'), message: t('errorPage.hostNotFound', { host }) };
    case -102:
      return { title: t('errorPage.unreachableTitle'), message: t('errorPage.refused', { host }) };
    case -7:
    case -118:
      return { title: t('errorPage.unreachableTitle'), message: t('errorPage.timedOut', { host }) };
    case -100:
    case -101:
    case -324:
      return { title: t('errorPage.unreachableTitle'), message: t('errorPage.connectionClosed', { host }) };
    case -20:
      return { title: t('errorPage.blockedPageTitle'), message: t('errorPage.blockedByAdBlocker', { host }) };
    case -312:
      return { title: t('errorPage.blockedAddressTitle'), message: t('errorPage.blockedAddressMessage') };
    default:
      if (isCertificateError(code)) {
        return {
          title: t('errorPage.insecureTitle'),
          message: t('errorPage.insecureMessage', { host }),
        };
      }
      return { title: t('errorPage.genericTitle'), message: t('errorPage.genericMessage', { host }) };
  }
}

function describeHttpsOnly(url: string): ErrorText {
  return {
    title: t('errorPage.httpsOnlyTitle'),
    message: t('errorPage.httpsOnlyMessage', { host: hostOf(url) ?? url }),
  };
}

const ICON_PATHS = {
  offline:
    '<path d="M2 8.8a15 15 0 0 1 4.2-2.6M10.7 5.1A15 15 0 0 1 22 8.8M5 12.9a10 10 0 0 1 5.2-2.7M16.8 11.5a10 10 0 0 1 2.2 1.4M8.5 16.4a5 5 0 0 1 7 0"/><path d="M12 20h.01"/><path d="m2 2 20 20"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  unreachable:
    '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>',
};

function iconFor(code: number, warning: boolean): string {
  const kind = code === ERR_INTERNET_DISCONNECTED ? 'offline' : warning ? 'shield' : 'unreachable';
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[kind]}</svg>`;
}

const RETRY_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>';

export function errorPageHtml(
  theme: string,
  code: number,
  name: string,
  url: string,
  proceedUrl: string | null = null,
  httpsOnly = false,
  text?: ErrorText,
): string {
  const { title, message } = text ?? (httpsOnly ? describeHttpsOnly(url) : describeError(code, url));
  const proceedLabel = escapeHtml(httpsOnly ? t('errorPage.continueHttp') : t('errorPage.continueAnyway'));
  const warning = proceedUrl !== null || isCertificateError(code);
  return `<head><meta charset="utf-8"><title>${escapeHtml(hostOf(url) ?? url)}</title><style>
${theme}
:root { color-scheme: light dark; --tone: ${warning ? 'var(--warn)' : 'var(--text-muted)'}; }
html, body { height: 100%; margin: 0; }
body { display: grid; place-items: center; padding: 32px 24px; box-sizing: border-box; color: var(--text); background: var(--page);
  font: 14px/1.55 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, 'Inter', sans-serif; -webkit-font-smoothing: antialiased; }
main { width: min(480px, 100%); margin-bottom: 6vh; animation: rise .3s cubic-bezier(.2,.8,.2,1) both; }
.icon { display: block; width: 30px; height: 30px; margin-bottom: 18px; color: var(--tone); }
h1 { margin: 0 0 6px; font-size: 24px; line-height: 1.25; font-weight: 650; letter-spacing: -.02em; text-wrap: balance; }
p { margin: 0; color: var(--text-muted); overflow-wrap: anywhere; text-wrap: pretty; }
footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 16px;
  margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--border); }
code { font: 11.5px/1.6 ui-monospace, 'SF Mono', Menlo, 'Cascadia Mono', Consolas, monospace; color: var(--text-muted); letter-spacing: .02em; overflow-wrap: anywhere; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }
button { display: inline-flex; align-items: center; gap: 7px; height: 32px; padding: 0 14px; border: 1px solid transparent; border-radius: 8px;
  cursor: pointer; background: var(--text); color: var(--page); font: inherit; font-size: 13px; font-weight: 600; transition: opacity .15s, transform .15s; }
button svg { width: 14px; height: 14px; transition: transform .4s; }
button:hover { opacity: .88; }
button:hover svg { transform: rotate(90deg); }
button:active { transform: scale(.97); }
button:focus-visible { outline: 2px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
button.link { padding: 0 10px; background: none; color: var(--text-muted); font-weight: 500; }
button.link:hover { opacity: 1; color: var(--tone); }
@keyframes rise { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { main, button, button svg { animation: none; transition: none; } }
</style></head><body><main>
<div class="icon">${iconFor(code, warning)}</div>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(message)}</p>
<footer><code>${escapeHtml(name)}</code><div class="actions">${
    proceedUrl
      ? `<button id="proceed" class="link" type="button">${proceedLabel}</button><button id="back" type="button">${escapeHtml(t('errorPage.backToSafety'))}</button>`
      : `<button id="retry" type="button">${RETRY_ICON}${escapeHtml(t('errorPage.retry'))}</button>`
  }</div></footer>
</main></body>`;
}

export function errorPageScript(
  theme: string,
  code: number,
  name: string,
  url: string,
  proceedUrl: string | null = null,
  httpsOnly = false,
  text?: ErrorText,
): string {
  return `(() => {
  if (location.protocol !== 'chrome-error:') return;
  document.documentElement.innerHTML = ${JSON.stringify(errorPageHtml(theme, code, name, url, proceedUrl, httpsOnly, text))};
  const on = (id, listener) => document.getElementById(id)?.addEventListener('click', listener);
  on('retry', () => location.replace(${JSON.stringify(url)}));
  on('back', () => (history.length > 1 ? history.back() : location.replace(${JSON.stringify(NEW_TAB_URL)})));
  on('proceed', () => location.assign(${JSON.stringify(proceedUrl)}));
})();`;
}
