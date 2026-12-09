import type { Session } from 'electron';
import { HEADER_STAGE, setSendStage } from './header-stages.js';
import { signInUserAgent } from '../app/page-preferences.js';

const SIGN_IN_ORIGIN = 'https://accounts.google.com/';

function withoutClientHints(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([key]) => !key.toLowerCase().startsWith('sec-ch-ua')));
}

export function signInRequestHeaders(
  url: string,
  headers: Record<string, string>,
  platform: NodeJS.Platform,
): Record<string, string> | null {
  const userAgent = signInUserAgent(url, platform);
  if (!userAgent) return null;
  const rewritten: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const name = key.toLowerCase();
    if (name !== 'user-agent' && !name.startsWith('sec-ch-ua')) rewritten[key] = value;
  }
  rewritten['User-Agent'] = userAgent;
  return rewritten;
}

// Firefox sends no client hints, so a tab presenting Firefox must not leak Chromium ones from its subresources.
export function signInTabHeaders(tabUserAgent: string, headers: Record<string, string>): Record<string, string> | null {
  if (!tabUserAgent.includes(' Firefox/')) return null;
  return Object.keys(headers).some((key) => key.toLowerCase().startsWith('sec-ch-ua'))
    ? withoutClientHints(headers)
    : null;
}

export function rewriteSignInHeaders(session: Session): void {
  setSendStage(session, HEADER_STAGE.signIn, ({ url, webContents }, headers) => {
    if (url.startsWith(SIGN_IN_ORIGIN)) return signInRequestHeaders(url, headers, process.platform);
    if (!webContents || webContents.isDestroyed()) return null;
    return signInTabHeaders(webContents.getUserAgent(), headers);
  });
}
