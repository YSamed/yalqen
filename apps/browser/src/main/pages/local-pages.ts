import { randomUUID } from 'node:crypto';
import { closeSync, createReadStream, openSync, readFileSync, readSync, unlinkSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { Session } from 'electron';
import { writeFileAtomic } from '../storage/json-file.js';
import { notFound } from './responses.js';

// Local files used to be opened as file:// pages. Electron keeps the
// grantFileProtocolExtraPrivileges fuse on for castLabs signing, so a file:// page
// shares an origin with every other local file: an image can be drawn to a canvas,
// a stylesheet read through the CSSOM, and a script executed. Chrome taints those
// reads; this scheme restores that by giving every local document its own origin and
// serving the document's resources from a second origin. The document still loads its
// own images, styles and scripts, but cannot read them back, and absolute file:
// references are refused by the document's policy.
export const LOCAL_SCHEME = 'yalqen-local';
const DOC_SUFFIX = '.doc';
const RES_SUFFIX = '.res';
const MAX_ENTRIES = 256;
const STORE_VERSION = 2;
const DOCUMENT_EXTENSIONS = new Set(['.html', '.htm', '.xhtml', '.svg']);
// Electron does not enforce CORS on protocol.handle responses: a CORS-mode request
// (one that carries Origin) reads the body back whatever the response headers say.
// So the handler refuses every CORS-mode request except module scripts and fonts
// from the document's own origin; <img crossorigin> or <link crossorigin> would
// otherwise read pixels or rules, and another origin could read the bytes.
const CORS_EXTENSIONS = new Set(['.js', '.mjs', '.woff', '.woff2', '.ttf', '.otf']);
const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xhtml': 'application/xhtml+xml; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
};

// The document may load its own resources from the resource origin, but file: is
// never a source, so an absolute file: image, stylesheet or script is refused even
// though the document itself is local. The policy is close to what a normal saved
// page expects: eval, wasm, blob: assets, network subresources and https: frames
// stay allowed, because the origin split (not the policy) is what blocks local reads.
const DOCUMENT_CSP = [
  "default-src 'none'",
  'base-uri yalqen-local:',
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: yalqen-local: http: https:",
  "style-src 'unsafe-inline' blob: yalqen-local: http: https:",
  'img-src data: blob: yalqen-local: http: https:',
  'media-src data: blob: yalqen-local: http: https:',
  'font-src data: blob: yalqen-local: http: https:',
  'connect-src http: https: ws: wss: data: blob:',
  'worker-src http: https: data: blob:',
  'object-src http: https: data: blob:',
  'frame-src http: https:',
  "frame-ancestors 'none'",
].join('; ');

// A local page's base URL points at its resource origin, so relative links would
// resolve there. Fragment links and relative History API calls are fixed up in the
// page itself; the resource origin also redirects document navigations, so this only
// avoids a round trip.
const PAGE_SHIM = `(() => {
  const page = location.href;
  const fix = (value) => (value == null ? value : new URL(value, page).href);
  const push = history.pushState;
  const replace = history.replaceState;
  history.pushState = function (state, title, url) { return push.call(history, state, title, fix(url)); };
  history.replaceState = function (state, title, url) { return replace.call(history, state, title, fix(url)); };
  addEventListener('click', (event) => {
    const link = event.target && event.target.closest ? event.target.closest('a[href^="#"]') : null;
    if (!link) return;
    event.preventDefault();
    const hash = link.getAttribute('href').slice(1);
    if (hash) location.hash = hash;
    else history.replaceState(history.state, '', page);
  }, true);
})();`;

interface Entry {
  file: string;
  directory: string;
  at: number;
  persist: boolean;
}

const entries = new Map<string, Entry>();
const tokensByFile = new Map<string, string>();
let storeFile: string | null = null;

interface SavedEntry {
  token: string;
  file: string;
}

function addEntry(token: string, file: string, persist: boolean, at: number): void {
  entries.set(token, { file, directory: path.dirname(file), at, persist });
  tokensByFile.set(file, token);
}

function dropEntry(token: string): void {
  const entry = entries.get(token);
  entries.delete(token);
  if (entry && tokensByFile.get(entry.file) === token) tokensByFile.delete(entry.file);
}

// Tokens are stable per file so a restored tab, a bookmark or a reopened file keep
// the same origin, and only the directories the user opened are written to disk.
export function initializeLocalPages(directory: string): void {
  storeFile = path.join(directory, 'local-pages.json');
  try {
    const data = JSON.parse(readFileSync(storeFile, 'utf8')) as { version?: unknown; entries?: unknown };
    if (data.version !== STORE_VERSION || !Array.isArray(data.entries)) return;
    for (const value of data.entries.slice(0, MAX_ENTRIES) as SavedEntry[]) {
      if (typeof value?.token !== 'string' || typeof value?.file !== 'string') continue;
      addEntry(value.token, path.resolve(value.file), true, 0);
    }
  } catch {}
}

function persistLocalPages(): void {
  if (!storeFile) return;
  const saved = [...entries]
    .filter(([, entry]) => entry.persist)
    .map(([token, entry]): SavedEntry => ({ token, file: entry.file }));
  const content = JSON.stringify({ version: STORE_VERSION, entries: saved });
  if (!writeFileAtomic(storeFile, content)) console.warn('[local-pages] could not save the open directories');
}

// Clear browsing data also forgets which local files were opened.
export function clearLocalPages(): void {
  entries.clear();
  tokensByFile.clear();
  navigatedDocuments.clear();
  if (!storeFile) return;
  try {
    unlinkSync(storeFile);
  } catch {}
}

function decodeSegment(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.includes('\0') ? null : decoded;
  } catch {
    return null;
  }
}

function encodePath(relative: string): string {
  return relative
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function documentUrl(token: string): string {
  const entry = entries.get(token);
  return entry ? `${LOCAL_SCHEME}://${token}${DOC_SUFFIX}/${encodePath(path.basename(entry.file))}` : '';
}

function resourceBase(token: string): string {
  const entry = entries.get(token);
  return entry ? `${LOCAL_SCHEME}://${token}${RES_SUFFIX}/${encodePath(path.basename(entry.file))}` : '';
}

function inside(directory: string, relative: string): string | null {
  if (!relative || relative.includes('\0')) return null;
  const resolved = path.resolve(directory, relative);
  const prefix = directory.endsWith(path.sep) ? directory : directory + path.sep;
  return resolved.startsWith(prefix) ? resolved : null;
}

async function readHead(file: string): Promise<Buffer | null> {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const buffer = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function readHeadSync(file: string): Buffer | null {
  let handle: number;
  try {
    handle = openSync(file, 'r');
  } catch {
    return null;
  }
  try {
    const buffer = Buffer.alloc(1024);
    const bytesRead = readSync(handle, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } catch {
    return null;
  } finally {
    closeSync(handle);
  }
}

function documentKind(extension: string, data: Buffer): 'html' | 'xhtml' | 'svg' | null {
  if (extension === '.svg') return 'svg';
  if (extension === '.xhtml') return 'xhtml';
  if (extension === '.html' || extension === '.htm') return 'html';
  const head = data.subarray(0, 1024).toString('utf8').trimStart().toLowerCase();
  if (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.startsWith('<body')
  )
    return 'html';
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'svg';
  return null;
}

function isDocumentFile(extension: string, data?: Buffer): boolean {
  if (DOCUMENT_EXTENSIONS.has(extension)) return true;
  // A file with a known non-document type is never sniffed.
  if (CONTENT_TYPES[extension]) return false;
  return documentKind(extension, data ?? Buffer.alloc(0)) !== null;
}

function declaresCharset(data: Buffer): boolean {
  const head = data.subarray(0, 2048).toString('latin1');
  return /<meta[^>]+charset\s*=/i.test(head) || /<\?xml[^>]+encoding\s*=/i.test(head);
}

function isUtf8(data: Buffer): boolean {
  return Buffer.compare(Buffer.from(data.toString('utf8'), 'utf8'), data) === 0;
}

function documentContentType(kind: 'html' | 'xhtml' | 'svg', data: Buffer): string {
  const base = kind === 'svg' ? 'image/svg+xml' : kind === 'xhtml' ? 'application/xhtml+xml' : 'text/html';
  // Let a page's own <meta charset> or XML declaration win; only add utf-8 when the
  // page does not declare anything and the bytes really are UTF-8.
  return declaresCharset(data) || !isUtf8(data) ? base : `${base}; charset=utf-8`;
}

function injectBase(markup: string, base: string, options: { shim: boolean; xml: boolean }): string {
  const baseTag = options.xml ? `<base href="${base}"/>` : `<base href="${base}">`;
  const head = `${baseTag}${options.shim ? `<script>${PAGE_SHIM}</script>` : ''}`;
  if (/<head(\s[^>]*)?>/i.test(markup)) return markup.replace(/<head(\s[^>]*)?>/i, (match) => `${match}${head}`);
  if (/<html(\s[^>]*)?>/i.test(markup))
    return markup.replace(/<html(\s[^>]*)?>/i, (match) => `${match}<head>${head}</head>`);
  if (/<!doctype[^>]*>/i.test(markup))
    return markup.replace(/<!doctype[^>]*>/i, (match) => `${match}<head>${head}</head>`);
  return `<head>${head}</head>${markup}`;
}

function injectSvgBase(markup: string, base: string): string {
  return markup.replace(/<svg(\s[^>]*)?>/i, (match) =>
    /xml:base\s*=/i.test(match) ? match : match.replace(/^<svg/i, `<svg xml:base="${base}"`),
  );
}

function responseHeaders(
  contentType: string,
  length?: number,
  options: { corsOrigin?: string } = {},
): Record<string, string> {
  return {
    'content-type': contentType,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(options.corsOrigin ? { 'access-control-allow-origin': options.corsOrigin, vary: 'origin' } : {}),
    ...(length === undefined ? {} : { 'content-length': String(length) }),
  };
}

export function openLocalPage(file: string, persist = true): string | null {
  const resolved = path.resolve(file);
  const name = path.basename(resolved);
  if (!name) return null;
  const existing = tokensByFile.get(resolved);
  if (existing && entries.has(existing)) {
    const entry = entries.get(existing);
    if (entry) {
      entry.at = Date.now();
      entry.persist ||= persist;
      persistLocalPages();
      return documentUrl(existing);
    }
  }
  const token = randomUUID();
  addEntry(token, resolved, persist, Date.now());
  while (entries.size > MAX_ENTRIES) {
    let oldestToken: string | undefined;
    let oldestAt = Infinity;
    for (const [candidate, entry] of entries) {
      if (entry.at < oldestAt) {
        oldestAt = entry.at;
        oldestToken = candidate;
      }
    }
    if (!oldestToken) break;
    dropEntry(oldestToken);
  }
  persistLocalPages();
  return documentUrl(token);
}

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
  if (!isDocumentFile(extension, readHeadSync(file) ?? Buffer.alloc(0))) return null;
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

export async function serveLocalRequest(address: string, headers: Headers): Promise<Response> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return notFound();
  }
  let token: string;
  let documentOrigin: boolean;
  if (url.protocol !== `${LOCAL_SCHEME}:`) return notFound();
  if (url.host.endsWith(DOC_SUFFIX)) {
    token = url.host.slice(0, -DOC_SUFFIX.length);
    documentOrigin = true;
  } else if (url.host.endsWith(RES_SUFFIX)) {
    token = url.host.slice(0, -RES_SUFFIX.length);
    documentOrigin = false;
  } else {
    return notFound();
  }
  const entry = entries.get(token);
  if (!entry) return notFound();
  entry.at = Date.now();

  const segments: string[] = [];
  for (const part of url.pathname.split('/').filter(Boolean)) {
    const decoded = decodeSegment(part);
    if (decoded === null) return notFound();
    segments.push(decoded);
  }
  const relative = segments.join('/');
  const target = inside(entry.directory, relative);
  if (!target) return notFound();
  const extension = path.extname(target).toLowerCase();
  const pageOrigin = `${LOCAL_SCHEME}://${token}${DOC_SUFFIX}`;
  const requestOrigin = headers.get('origin');
  if (requestOrigin !== null && (documentOrigin || requestOrigin !== pageOrigin || !CORS_EXTENSIONS.has(extension)))
    return notFound();

  if (documentOrigin) {
    if (target !== entry.file) {
      // Another file reached through this document's origin moves to its own
      // origin, so two local files never share a window's origin.
      const info = await fs.stat(target).catch(() => null);
      if (!info?.isFile()) return notFound();
      if (!isDocumentFile(extension, (await readHead(target)) ?? Buffer.alloc(0))) return notFound();
      const other = openLocalPage(target, entry.persist);
      return other ? Response.redirect(other, 302) : notFound();
    }
    const data = await fs.readFile(target).catch(() => null);
    if (!data) return notFound();
    const kind = documentKind(extension, data);
    if (!kind) return notFound();
    // Read and inject as latin1 so every byte of a non-UTF-8 page survives the round
    // trip; the injected tags and URL are ASCII.
    const markup = data.toString('latin1');
    const body =
      kind === 'svg'
        ? injectSvgBase(markup, resourceBase(token))
        : injectBase(markup, resourceBase(token), { shim: kind === 'html', xml: kind === 'xhtml' });
    return new Response(Buffer.from(body, 'latin1'), {
      headers: {
        ...responseHeaders(documentContentType(kind, data)),
        'content-security-policy': DOCUMENT_CSP,
      },
    });
  }

  // Documents reached through the resource origin move to their own document
  // origin. SVG is also an image source, so only a navigation moves it.
  const navigates = (headers.get('accept') ?? '').toLowerCase().includes('text/html');
  const sniffed = DOCUMENT_EXTENSIONS.has(extension) ? null : await readHead(target);
  if (isDocumentFile(extension, sniffed ?? Buffer.alloc(0)) && (extension !== '.svg' || navigates)) {
    const other = openLocalPage(target, entry.persist);
    return other ? Response.redirect(other, 302) : notFound();
  }

  const info = await fs.stat(target).catch(() => null);
  if (!info?.isFile()) return notFound();
  const contentType = CONTENT_TYPES[extension] ?? 'application/octet-stream';
  const corsOrigin = CORS_EXTENSIONS.has(extension) ? pageOrigin : undefined;
  const range = headers.get('range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const [, first, last] = match;
      let start: number;
      let end: number;
      if (!first) {
        // bytes=-N asks for the final N bytes, not the first N + 1.
        const suffix = Number(last);
        if (!Number.isFinite(suffix) || suffix <= 0 || info.size === 0)
          return rangeNotSatisfiable(contentType, info.size);
        start = Math.max(0, info.size - suffix);
        end = info.size - 1;
      } else {
        start = Number(first);
        end = last ? Math.min(Number(last), info.size - 1) : info.size - 1;
      }
      if (Number.isFinite(start) && start <= end && start < info.size) {
        return new Response(Readable.toWeb(createReadStream(target, { start, end })) as unknown as ReadableStream, {
          status: 206,
          headers: {
            ...responseHeaders(contentType, end - start + 1, { corsOrigin }),
            'accept-ranges': 'bytes',
            'content-range': `bytes ${start}-${end}/${info.size}`,
          },
        });
      }
      return rangeNotSatisfiable(contentType, info.size);
    }
  }
  return new Response(Readable.toWeb(createReadStream(target)) as unknown as ReadableStream, {
    headers: { ...responseHeaders(contentType, info.size, { corsOrigin }), 'accept-ranges': 'bytes' },
  });
}

function rangeNotSatisfiable(contentType: string, size: number): Response {
  return new Response(null, {
    status: 416,
    headers: { ...responseHeaders(contentType), 'content-range': `bytes */${size}` },
  });
}

// Only browsing sessions serve local pages; the window interface session never does.
export function serveLocalPages(session: Session): void {
  session.protocol.handle(LOCAL_SCHEME, (request) => serveLocalRequest(request.url, request.headers));
}
