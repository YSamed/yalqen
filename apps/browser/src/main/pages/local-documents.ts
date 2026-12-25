import { isUtf8 } from 'node:buffer';
import { closeSync, openSync, readSync } from 'node:fs';
import fs from 'node:fs/promises';

const DOCUMENT_KINDS: Record<string, 'html' | 'xhtml' | 'svg'> = {
  '.html': 'html',
  '.htm': 'html',
  '.shtml': 'html',
  '.shtm': 'html',
  '.ehtml': 'html',
  '.xhtml': 'xhtml',
  '.xht': 'xhtml',
  '.xhtm': 'xhtml',
  '.svg': 'svg',
};
export const CONTENT_TYPES: Record<string, string> = {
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
export const DOCUMENT_CSP = [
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

export async function readHead(file: string): Promise<Buffer | null> {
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

export function readHeadSync(file: string): Buffer | null {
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

export function documentKind(extension: string, data: Buffer): 'html' | 'xhtml' | 'svg' | null {
  if (DOCUMENT_KINDS[extension]) return DOCUMENT_KINDS[extension];
  const head = data.subarray(0, 1024).toString('utf8').trimStart().toLowerCase();
  if (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.startsWith('<body')
  )
    return 'html';
  if (head.startsWith('<svg')) return 'svg';
  const root = head.startsWith('<?xml') ? /<(svg\b|html(?=[\s>]))/.exec(head)?.[1] : undefined;
  return root === 'html' ? 'xhtml' : root === 'svg' ? 'svg' : null;
}

// A file with a known type is never sniffed, so its head is null.
export function isDocumentFile(extension: string, head: Buffer | null): boolean {
  if (DOCUMENT_KINDS[extension]) return true;
  if (CONTENT_TYPES[extension]) return false;
  return head !== null && documentKind(extension, head) !== null;
}

function declaresCharset(data: Buffer): boolean {
  const head = data.subarray(0, 2048).toString('latin1');
  return /<meta[^>]+charset\s*=/i.test(head) || /<\?xml[^>]+encoding\s*=/i.test(head);
}

export function documentContentType(kind: 'html' | 'xhtml' | 'svg', data: Buffer): string {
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

// Read and inject as latin1 so every byte of a non-UTF-8 page survives the round
// trip; the injected tags and URL are ASCII.
export function withBase(data: Buffer, kind: 'html' | 'xhtml' | 'svg', base: string): Buffer<ArrayBuffer> {
  const markup = data.toString('latin1');
  const body =
    kind === 'svg'
      ? injectSvgBase(markup, base)
      : injectBase(markup, base, { shim: kind === 'html', xml: kind === 'xhtml' });
  return Buffer.from(body, 'latin1');
}
