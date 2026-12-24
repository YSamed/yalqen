import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Session } from 'electron';
import {
  CONTENT_TYPES,
  DOCUMENT_CSP,
  documentContentType,
  documentKind,
  isDocumentFile,
  readHead,
  withBase,
} from './local-documents.js';
import {
  DOC_SUFFIX,
  LOCAL_SCHEME,
  localEntry,
  openLocalPage,
  RES_SUFFIX,
  resourceBase,
  type LocalEntry,
} from './local-page-store.js';
import { notFound } from './responses.js';

// Electron does not enforce CORS on protocol.handle responses: a CORS-mode request
// (one that carries Origin) reads the body back whatever the response headers say.
// So the handler refuses every CORS-mode request except module scripts and fonts
// from the document's own origin; <img crossorigin> or <link crossorigin> would
// otherwise read pixels or rules, and another origin could read the bytes.
const CORS_EXTENSIONS = new Set(['.js', '.mjs', '.woff', '.woff2', '.ttf', '.otf']);

interface LocalRequest {
  token: string;
  // The document origin serves only the opened file; the resource origin serves its directory.
  documentOrigin: boolean;
  entry: LocalEntry;
  target: string;
  extension: string;
}

interface ByteRange {
  start: number;
  end: number;
}

function decodeSegment(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.includes('\0') ? null : decoded;
  } catch {
    return null;
  }
}

function inside(directory: string, relative: string): string | null {
  if (!relative || relative.includes('\0')) return null;
  const resolved = path.resolve(directory, relative);
  const prefix = directory.endsWith(path.sep) ? directory : directory + path.sep;
  return resolved.startsWith(prefix) ? resolved : null;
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

function originOf(host: string): Pick<LocalRequest, 'token' | 'documentOrigin'> | null {
  if (host.endsWith(DOC_SUFFIX)) return { token: host.slice(0, -DOC_SUFFIX.length), documentOrigin: true };
  if (host.endsWith(RES_SUFFIX)) return { token: host.slice(0, -RES_SUFFIX.length), documentOrigin: false };
  return null;
}

function parseRequest(address: string): LocalRequest | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== `${LOCAL_SCHEME}:`) return null;
  const origin = originOf(url.host);
  const entry = origin && localEntry(origin.token);
  if (!entry) return null;
  entry.at = Date.now();

  const segments: string[] = [];
  for (const part of url.pathname.split('/').filter(Boolean)) {
    const decoded = decodeSegment(part);
    if (decoded === null) return null;
    segments.push(decoded);
  }
  const target = inside(entry.directory, segments.join('/'));
  return target ? { ...origin, entry, target, extension: path.extname(target).toLowerCase() } : null;
}

export async function serveLocalRequest(address: string, headers: Headers): Promise<Response> {
  const request = parseRequest(address);
  if (!request) return notFound();
  const { token, documentOrigin, extension } = request;
  const pageOrigin = `${LOCAL_SCHEME}://${token}${DOC_SUFFIX}`;
  const requestOrigin = headers.get('origin');
  if (requestOrigin !== null && (documentOrigin || requestOrigin !== pageOrigin || !CORS_EXTENSIONS.has(extension)))
    return notFound();
  return documentOrigin ? serveDocument(request) : serveResource(request, pageOrigin, headers);
}

// Every document gets its own origin, so two local files never share a window's origin.
function moveToOwnOrigin({ target, entry }: LocalRequest): Response {
  const other = openLocalPage(target, entry.persist);
  return other ? Response.redirect(other, 302) : notFound();
}

async function serveDocument(request: LocalRequest): Promise<Response> {
  const { token, entry, target, extension } = request;
  if (target !== entry.file) {
    const info = await fs.stat(target).catch(() => null);
    if (!info?.isFile()) return notFound();
    const head = CONTENT_TYPES[extension] ? null : await readHead(target);
    return isDocumentFile(extension, head) ? moveToOwnOrigin(request) : notFound();
  }
  const data = await fs.readFile(target).catch(() => null);
  const kind = data && documentKind(extension, data);
  if (!kind) return notFound();
  return new Response(withBase(data, kind, resourceBase(token)), {
    headers: {
      ...responseHeaders(documentContentType(kind, data)),
      'content-security-policy': DOCUMENT_CSP,
    },
  });
}

async function serveResource(request: LocalRequest, pageOrigin: string, headers: Headers): Promise<Response> {
  const { target, extension } = request;
  // Documents reached through the resource origin move to their own document
  // origin. SVG is also an image source, so only a navigation moves it.
  const navigates = (headers.get('accept') ?? '').toLowerCase().includes('text/html');
  const head = CONTENT_TYPES[extension] ? null : await readHead(target);
  if (isDocumentFile(extension, head) && (extension !== '.svg' || navigates)) return moveToOwnOrigin(request);

  const info = await fs.stat(target).catch(() => null);
  if (!info?.isFile()) return notFound();
  const contentType = CONTENT_TYPES[extension] ?? 'application/octet-stream';
  const corsOrigin = CORS_EXTENSIONS.has(extension) ? pageOrigin : undefined;
  const range = requestedRange(headers.get('range'), info.size);
  if (range === 'unsatisfiable') return rangeNotSatisfiable(contentType, info.size);
  const body = Readable.toWeb(createReadStream(target, range ?? undefined)) as unknown as ReadableStream;
  if (!range)
    return new Response(body, {
      headers: { ...responseHeaders(contentType, info.size, { corsOrigin }), 'accept-ranges': 'bytes' },
    });
  return new Response(body, {
    status: 206,
    headers: {
      ...responseHeaders(contentType, range.end - range.start + 1, { corsOrigin }),
      'accept-ranges': 'bytes',
      'content-range': `bytes ${range.start}-${range.end}/${info.size}`,
    },
  });
}

function requestedRange(header: string | null, size: number): ByteRange | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!match) return null;
  const [, first, last] = match;
  if (!first) {
    // bytes=-N asks for the final N bytes, not the first N + 1.
    const suffix = Number(last);
    return Number.isFinite(suffix) && suffix > 0 && size > 0
      ? { start: Math.max(0, size - suffix), end: size - 1 }
      : 'unsatisfiable';
  }
  const start = Number(first);
  const end = last ? Math.min(Number(last), size - 1) : size - 1;
  return Number.isFinite(start) && start <= end && start < size ? { start, end } : 'unsatisfiable';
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
