import { randomUUID } from 'node:crypto';
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { Session } from 'electron';
import { notFound } from './responses.js';

// Local files used to be opened as file:// pages. Electron keeps the
// grantFileProtocolExtraPrivileges fuse on for castLabs signing, so a file:// page
// shares an origin with every other local file: an image can be drawn to a canvas,
// a stylesheet read through the CSSOM, and a script executed. Chrome taints those
// reads; this scheme restores that by serving a local document and its resources
// from two different origins. The document still loads its own images, styles and
// scripts, but cannot read them back, and absolute file: references are refused by
// the document's policy.
export const LOCAL_SCHEME = 'yalqen-local';
const DOC_HOST = 'localdoc';
const RES_HOST = 'localres';
const MAX_ENTRIES = 256;
// file: documents that keep the native handler. The viewer renders these without a
// script-capable document, so they do not need the isolated origin.
const NATIVE_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.ico',
  '.bmp',
  '.txt',
  '.md',
  '.mp4',
  '.webm',
  '.mp3',
  '.wav',
  '.ogg',
  '.flac',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.mhtml',
  '.mht',
]);
const DOCUMENT_EXTENSIONS = new Set(['.html', '.htm', '.xhtml', '.svg']);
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
// though the document itself is local.
const DOCUMENT_CSP = [
  "default-src 'none'",
  'base-uri yalqen-local:',
  "script-src 'unsafe-inline' yalqen-local: https:",
  "style-src 'unsafe-inline' yalqen-local: https:",
  'img-src data: yalqen-local: https:',
  'media-src data: yalqen-local: https:',
  'font-src data: yalqen-local: https:',
  'connect-src http: https: ws: wss: data: blob:',
  'worker-src http: https: data: blob:',
  'object-src http: https: data: blob:',
  "frame-src 'none'",
  "frame-ancestors 'none'",
].join('; ');

interface Entry {
  directory: string;
  at: number;
  persist: boolean;
}

const entries = new Map<string, Entry>();
let storeFile: string | null = null;

interface SavedEntry {
  token: string;
  directory: string;
}

// Tokens stay valid across restarts so a restored local tab or a bookmark opens the
// same document again. The file lists only directories the user opened.
export function initializeLocalPages(directory: string): void {
  storeFile = path.join(directory, 'local-pages.json');
  try {
    const data = JSON.parse(readFileSync(storeFile, 'utf8')) as { version?: unknown; entries?: unknown };
    if (data.version !== 1 || !Array.isArray(data.entries)) return;
    for (const value of data.entries.slice(0, MAX_ENTRIES) as SavedEntry[]) {
      if (typeof value?.token !== 'string' || typeof value?.directory !== 'string') continue;
      entries.set(value.token, { directory: value.directory, at: 0, persist: true });
    }
  } catch {}
}

function persistLocalPages(): void {
  if (!storeFile) return;
  const saved = [...entries]
    .filter(([, entry]) => entry.persist)
    .map(([token, entry]): SavedEntry => ({ token, directory: entry.directory }));
  try {
    writeFileSync(storeFile, JSON.stringify({ version: 1, entries: saved }), { mode: 0o600 });
  } catch (error) {
    console.warn('[local-pages] could not save the open directories:', error);
  }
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

function documentUrl(token: string, relative: string): string {
  return `${LOCAL_SCHEME}://${DOC_HOST}/${encodeURIComponent(token)}/${encodePath(relative)}`;
}

function inside(directory: string, relative: string): string | null {
  if (!relative || relative.includes('\0')) return null;
  const resolved = path.resolve(directory, relative);
  return resolved.startsWith(directory + path.sep) ? resolved : null;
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

export function openLocalPage(file: string, persist = true): string | null {
  const name = path.basename(file);
  if (!name) return null;
  const token = randomUUID();
  entries.set(token, { directory: path.dirname(file), at: Date.now(), persist });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  persistLocalPages();
  return documentUrl(token, name);
}

// Redirect a top-level file: document to the isolated viewer. Files the native
// viewer renders without script keep their file: URL.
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
  const extension = path.extname(file).toLowerCase();
  if (NATIVE_EXTENSIONS.has(extension)) return null;
  const target = openLocalPage(file, persist);
  return target ? { redirectURL: target } : null;
}

function documentKind(extension: string, data: Buffer): 'html' | 'svg' | null {
  if (extension === '.svg') return 'svg';
  if (['.html', '.htm', '.xhtml'].includes(extension)) return 'html';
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

function injectBase(html: string, base: string): string {
  const tag = `<base href="${base}">`;
  if (/<head(\s[^>]*)?>/i.test(html)) return html.replace(/<head(\s[^>]*)?>/i, (match) => `${match}${tag}`);
  if (/<html(\s[^>]*)?>/i.test(html))
    return html.replace(/<html(\s[^>]*)?>/i, (match) => `${match}<head>${tag}</head>`);
  if (/<!doctype[^>]*>/i.test(html)) return html.replace(/<!doctype[^>]*>/i, (match) => `${match}<head>${tag}</head>`);
  return `<head>${tag}</head>${html}`;
}

function injectSvgBase(svg: string, base: string): string {
  return svg.replace(/<svg(\s[^>]*)?>/i, (match) =>
    /xml:base\s*=/i.test(match) ? match : match.replace(/^<svg/i, `<svg xml:base="${base}"`),
  );
}

function responseHeaders(contentType: string, length?: number): Record<string, string> {
  return {
    'content-type': contentType,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(length === undefined ? {} : { 'content-length': String(length) }),
  };
}

export async function serveLocalRequest(address: string, headers: Headers): Promise<Response> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return notFound();
  }
  if (url.protocol !== `${LOCAL_SCHEME}:` || (url.host !== DOC_HOST && url.host !== RES_HOST)) return notFound();
  const segments: string[] = [];
  for (const part of url.pathname.split('/').filter(Boolean)) {
    const decoded = decodeSegment(part);
    if (decoded === null) return notFound();
    segments.push(decoded);
  }
  const token = segments.shift();
  if (!token) return notFound();
  const entry = entries.get(token);
  if (!entry) return notFound();
  entry.at = Date.now();
  const relative = segments.join('/');
  const target = inside(entry.directory, relative);
  if (!target) return notFound();
  const extension = path.extname(target).toLowerCase();

  if (url.host === DOC_HOST) {
    const data = await fs.readFile(target).catch(() => null);
    if (!data) return notFound();
    const kind = documentKind(extension, data);
    if (!kind) return notFound();
    const base = `${LOCAL_SCHEME}://${RES_HOST}/${encodeURIComponent(token)}/`;
    const text = data.toString('utf8');
    const body = kind === 'svg' ? injectSvgBase(text, base) : injectBase(text, base);
    return new Response(body, {
      headers: {
        ...responseHeaders(kind === 'svg' ? 'image/svg+xml; charset=utf-8' : 'text/html; charset=utf-8'),
        'content-security-policy': DOCUMENT_CSP,
      },
    });
  }

  // Documents reached through a base-relative link are served by the document
  // origin, so a local page never becomes a document on the resource origin.
  const isDocument =
    DOCUMENT_EXTENSIONS.has(extension) ||
    (!CONTENT_TYPES[extension] && documentKind(extension, (await readHead(target)) ?? Buffer.alloc(0)));
  // SVG is also a resource (an <img> source); only a navigation to it moves to the
  // document origin, so a page cannot draw a local SVG to a canvas and read it.
  const navigates = (headers.get('accept') ?? '').toLowerCase().includes('text/html');
  if (isDocument && (extension !== '.svg' || navigates)) return Response.redirect(documentUrl(token, relative), 302);

  const info = await fs.stat(target).catch(() => null);
  if (!info?.isFile()) return notFound();
  const contentType = CONTENT_TYPES[extension] ?? 'application/octet-stream';
  const range = headers.get('range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
      if (Number.isFinite(start) && start <= end && start < info.size) {
        return new Response(Readable.toWeb(createReadStream(target, { start, end })) as unknown as ReadableStream, {
          status: 206,
          headers: {
            ...responseHeaders(contentType, end - start + 1),
            'accept-ranges': 'bytes',
            'content-range': `bytes ${start}-${end}/${info.size}`,
          },
        });
      }
      return new Response(null, {
        status: 416,
        headers: { ...responseHeaders(contentType), 'content-range': `bytes */${info.size}` },
      });
    }
  }
  return new Response(Readable.toWeb(createReadStream(target)) as unknown as ReadableStream, {
    headers: { ...responseHeaders(contentType, info.size), 'accept-ranges': 'bytes' },
  });
}

// Only browsing sessions serve local pages; the window interface session never does.
export function serveLocalPages(session: Session): void {
  session.protocol.handle(LOCAL_SCHEME, (request) => serveLocalRequest(request.url, request.headers));
}
