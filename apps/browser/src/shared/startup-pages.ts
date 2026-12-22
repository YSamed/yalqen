import { readingUrl } from './reading-list.js';

export const webPageUrl = (value: unknown): string | null =>
  typeof value === 'string' ? readingUrl(value.trim(), 8192) : null;
export function sanitizeStartupUrls(value: unknown[]): string[] {
  return [...new Set(value.slice(0, 100).flatMap((url) => webPageUrl(url) ?? []))].slice(0, 20);
}
export function startupPages(behavior: string, urls: readonly string[], resume: boolean): string[] {
  return behavior === 'pages' && !resume ? [...urls] : [];
}
