import suggestions from '../../dist/main/address-bar/suggestions.js';
import hosts from '../../dist/shared/hosts.js';

/** The index HistoryStore gives for these visits, newest first, without a database. */
export function indexHistory(visits) {
  const pages = new Map();
  const favicons = new Map();
  for (const { url, title, visitedAt, faviconUrl } of visits) {
    const known = pages.get(url);
    pages.set(url, known ? { ...known, visits: known.visits + 1 } : suggestions.indexPage(url, title, 1, visitedAt));
    const host = hosts.displayHost(url);
    if (faviconUrl && !favicons.has(host)) favicons.set(host, faviconUrl);
  }
  return { pages: [...pages.values()], favicons };
}
