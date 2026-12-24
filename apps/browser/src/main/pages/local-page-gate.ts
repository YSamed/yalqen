import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTENT_TYPES, isDocumentFile, readHeadSync } from './local-documents.js';
import { DOC_SUFFIX, forgetLocalEntries, LOCAL_SCHEME, openLocalPage, RES_SUFFIX } from './local-page-store.js';

// Redirect a top-level file: document to the isolated viewer. Only HTML-like
// documents move: PDF, images, text, media, source files and directory listings keep
// the native file: viewer they had before.
export function localPageRedirect(
  details: { url: string; resourceType: string },
  persist = true,
): {
  redirectURL: string;
} | null {
  if (details.resourceType !== 'mainFrame' || !details.url.startsWith('file:')) return null;
  let file: string;
  try {
    file = fileURLToPath(details.url);
  } catch {
    return null;
  }
  if (file.endsWith(path.sep)) return null;
  const extension = path.extname(file).toLowerCase();
  if (!isDocumentFile(extension, CONTENT_TYPES[extension] ? null : readHeadSync(file))) return null;
  const target = openLocalPage(file, persist);
  return target ? { redirectURL: target } : null;
}

interface LocalRequestDetails {
  url: string;
  resourceType: string;
  frame?: { origin: string; url?: string } | null;
  webContentsId?: number;
}

const MAX_NAVIGATING_CONTENTS = 256;
// Local document tokens each tab has navigated to, by webContents id: a main-frame
// navigation starts the set again and a frame navigation adds to it.
const navigatedDocuments = new Map<number, Set<string>>();

function documentToken(url: string): string | null {
  try {
    const { host } = new URL(url);
    return host.endsWith(DOC_SUFFIX) ? host.slice(0, -DOC_SUFFIX.length) : null;
  } catch {
    return null;
  }
}

function noteNavigation(details: LocalRequestDetails): void {
  const id = details.webContentsId;
  if (id === undefined || (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame')) return;
  const token = details.url.startsWith(`${LOCAL_SCHEME}:`) ? documentToken(details.url) : null;
  if (details.resourceType === 'mainFrame') navigatedDocuments.delete(id);
  if (!token) return;
  const tokens = navigatedDocuments.get(id) ?? new Set<string>();
  tokens.add(token);
  navigatedDocuments.set(id, tokens);
  if (navigatedDocuments.size > MAX_NAVIGATING_CONTENTS) {
    const oldest = navigatedDocuments.keys().next().value;
    if (oldest !== undefined) navigatedDocuments.delete(oldest);
  }
}

const SUBRESOURCE_TYPES = new Set(['image', 'stylesheet', 'script', 'font', 'media']);

function frameOrigin(details: LocalRequestDetails): string | null {
  try {
    return details.frame?.origin ?? null;
  } catch {
    return null;
  }
}

function uncommitted(details: LocalRequestDetails): boolean {
  try {
    return !details.frame || (details.frame.url === '' && details.frame.origin === 'null');
  } catch {
    return false;
  }
}

// Electron treats a fetch of this scheme from any page as readable, and does not
// always send Origin, so the handler alone cannot tell a page's own <img> from a
// foreign page reading the directory. Only the page's own document origin may load
// subresources from its resource origin, and only as subresources.
function localResourceAllowed(details: LocalRequestDetails): boolean {
  if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') return true;
  let host: string;
  try {
    host = new URL(details.url).host;
  } catch {
    return false;
  }
  if (!host.endsWith(RES_SUFFIX) || !SUBRESOURCE_TYPES.has(details.resourceType)) return false;
  const token = host.slice(0, -RES_SUFFIX.length);
  // Chromium can ask for a document's first subresources before the browser process
  // has committed the document; the frame is then missing or still has no URL and an
  // opaque origin. The tab that just navigated to that document is the only one that
  // may load them in that gap.
  if (uncommitted(details))
    return details.webContentsId !== undefined && !!navigatedDocuments.get(details.webContentsId)?.has(token);
  return frameOrigin(details) === `${LOCAL_SCHEME}://${token}${DOC_SUFFIX}`;
}

// The verdict for local requests in every browsing session's request gate: redirect
// a file: document, refuse a foreign read of the local scheme, otherwise no say.
export function localPageVerdict(
  details: LocalRequestDetails,
  persist = true,
): { redirectURL: string } | { cancel: true } | null {
  noteNavigation(details);
  if (details.url.startsWith(`${LOCAL_SCHEME}:`)) return localResourceAllowed(details) ? null : { cancel: true };
  return localPageRedirect(details, persist);
}

// The request gate used by main.ts: a local verdict wins over the session's other
// verdict (the threat guard on the developer session).
export function localPageGate(
  details: LocalRequestDetails,
  persist: boolean,
  blocked: boolean,
): { redirectURL: string } | { cancel: boolean } {
  return localPageVerdict(details, persist) ?? { cancel: blocked };
}

// Clear browsing data also forgets which local files were opened.
export function clearLocalPages(): void {
  forgetLocalEntries();
  navigatedDocuments.clear();
}
