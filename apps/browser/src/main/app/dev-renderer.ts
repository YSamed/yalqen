import path from 'node:path';
import type { WebContents } from 'electron';
import { INTERFACE_URL } from '../pages/interface-pages.js';

const DEV_SERVER_VARIABLE = 'YALQEN_DEV_SERVER_URL';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function devServerOrigin(): string | null {
  const value = process.env[DEV_SERVER_VARIABLE]?.trim();
  if (!value) return null;
  try {
    const url = new URL(value.endsWith('/') ? value : `${value}/`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('not an http address');
    if (!LOOPBACK_HOSTS.has(url.hostname)) throw new Error('not a loopback address');
    return url.href;
  } catch {
    throw new Error(`${DEV_SERVER_VARIABLE} is not a loopback http address: ${value}`);
  }
}

function pageUrl(origin: string, page: string, query: Record<string, string>): string {
  const url = new URL(path.basename(page), origin);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return url.href;
}

export function devRendererUrl(page: string, query: Record<string, string> = {}): string | null {
  const origin = devServerOrigin();
  return origin ? pageUrl(origin, page, query) : null;
}

export function loadRenderer(contents: WebContents, page: string, query: Record<string, string> = {}): Promise<void> {
  return contents.loadURL(devRendererUrl(page, query) ?? pageUrl(INTERFACE_URL, page, query));
}
