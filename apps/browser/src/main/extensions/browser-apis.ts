import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import { readingUrl, type ReadingEntry } from '../../shared/reading-list.js';
import type { ExtensionBridgeEvent } from '../../shared/extension-bridge.js';
import { isWebUrl, type HistoryEntry } from '../library/history.js';
import type { ReadingListStore } from '../library/reading-list.js';
import type { SavedTab } from '../tabs/persistence.js';

export const MAX_SESSION_RESULTS = 25;
const MAX_TOP_SITES = 20;
const STORAGE_TYPES: Record<string, string> = {
  cookies: 'cookies',
  localStorage: 'localstorage',
  indexedDB: 'indexdb',
  serviceWorkers: 'serviceworkers',
  fileSystems: 'filesystem',
  webSQL: 'websql',
  cacheStorage: 'cachestorage',
};
const LIBRARY_TYPES = ['history', 'downloads'] as const;
// Chrome removes nothing for these any more, and cleaner extensions still ask for them.
const OBSOLETE_TYPES = ['appcache', 'pluginData', 'serverBoundCertificates'];
const DATA_TYPES = [...Object.keys(STORAGE_TYPES), ...LIBRARY_TYPES, 'cache', ...OBSOLETE_TYPES];

export interface BrowserApiHost {
  closedTabs(): readonly SavedTab[];
  reopenClosed(sessionId: string | null): WebContents | null;
  history(): readonly HistoryEntry[];
  readingList: ReadingListStore;
  readingListChanged(): void;
  searchUrl(text: string): string;
  clearLibrary(since: number, kinds: { history: boolean; downloads: boolean }): void;
  clearCache(): Promise<void>;
  clearStorage(storages: string[], origins: string[] | null): Promise<void>;
}

type Details = Record<string, unknown>;
const details = (value: unknown): Details => (typeof value === 'object' && value !== null ? (value as Details) : {});

export function closedSessions(tabs: readonly SavedTab[], seesUrls: boolean, max = MAX_SESSION_RESULTS) {
  return [...tabs]
    .reverse()
    .slice(0, Math.max(0, Math.min(max, MAX_SESSION_RESULTS)))
    .map((tab) => ({
      lastModified: Math.floor((tab.closedAt ?? 0) / 1000),
      tab: {
        sessionId: tab.id,
        index: -1,
        windowId: -1,
        groupId: -1,
        active: false,
        highlighted: false,
        selected: false,
        pinned: false,
        incognito: false,
        discarded: false,
        autoDiscardable: true,
        ...(seesUrls ? { url: tab.url, title: tab.title, favIconUrl: tab.faviconUrl ?? undefined } : {}),
      },
    }));
}

export function topSites(entries: readonly HistoryEntry[], max = MAX_TOP_SITES): { url: string; title: string }[] {
  const sites = new Map<string, { title: string; count: number; last: number }>();
  for (const entry of entries) {
    if (!isWebUrl(entry.url)) continue;
    const site = sites.get(entry.url) ?? { title: entry.title, count: 0, last: 0 };
    site.count += 1;
    if (entry.visitedAt >= site.last) {
      site.last = entry.visitedAt;
      site.title = entry.title || site.title;
    }
    sites.set(entry.url, site);
  }
  return [...sites]
    .sort(([, a], [, b]) => b.count - a.count || b.last - a.last)
    .slice(0, max)
    .map(([url, { title }]) => ({ url, title }));
}

// shortcut: Yalqen keeps no edit time, so lastUpdateTime is the time the entry was added.
export function chromeReadingEntry(entry: ReadingEntry) {
  return {
    url: entry.url,
    title: entry.title,
    hasBeenRead: entry.read,
    creationTime: entry.addedAt,
    lastUpdateTime: entry.addedAt,
  };
}

export function readingListChanges(
  before: readonly ReadingEntry[],
  after: readonly ReadingEntry[],
): [ExtensionBridgeEvent, unknown[]][] {
  const old = new Map(before.map((entry) => [entry.url, entry]));
  const now = new Map(after.map((entry) => [entry.url, entry]));
  const changes: [ExtensionBridgeEvent, unknown[]][] = [];
  for (const entry of after) {
    const previous = old.get(entry.url);
    if (!previous) changes.push(['readingList.onEntryAdded', [chromeReadingEntry(entry)]]);
    else if (previous.read !== entry.read || previous.title !== entry.title)
      changes.push(['readingList.onEntryUpdated', [chromeReadingEntry(entry)]]);
  }
  for (const entry of before)
    if (!now.has(entry.url)) changes.push(['readingList.onEntryRemoved', [chromeReadingEntry(entry)]]);
  return changes;
}

export interface RemovalPlan {
  since: number;
  history: boolean;
  downloads: boolean;
  cache: boolean;
  storages: string[];
  origins: string[] | null;
}

// Electron clears cookies and site storage without a time filter, so a ranged request for them is refused rather
// than widened to everything the user has.
export function removalPlan(options: unknown, dataToRemove: unknown): RemovalPlan {
  const { since: rawSince, origins: rawOrigins, excludeOrigins } = details(options);
  const since = typeof rawSince === 'number' && Number.isFinite(rawSince) && rawSince > 0 ? rawSince : 0;
  const types = details(dataToRemove);
  for (const key of Object.keys(types))
    if (types[key] === true && !DATA_TYPES.includes(key)) throw new Error(`Yalqen cannot remove ${key} data.`);
  const storages = Object.keys(STORAGE_TYPES)
    .filter((key) => types[key] === true)
    .map((key) => STORAGE_TYPES[key]!);
  if (Array.isArray(excludeOrigins) && excludeOrigins.length > 0)
    throw new Error('Yalqen cannot keep data for excludeOrigins.');
  const origins = Array.isArray(rawOrigins)
    ? rawOrigins.map((origin) => {
        const parsed = typeof origin === 'string' && URL.canParse(origin) ? new URL(origin) : null;
        if (!parsed || !/^https?:$/.test(parsed.protocol)) throw new Error(`Invalid origin: ${String(origin)}`);
        return parsed.origin;
      })
    : null;
  const plan = {
    since,
    history: types.history === true,
    downloads: types.downloads === true,
    cache: types.cache === true,
    storages,
    origins,
  };
  if (origins && (plan.history || plan.downloads || plan.cache))
    throw new Error('Yalqen removes only cookies and site storage for given origins.');
  if (since > 0 && storages.length > 0)
    throw new Error('Yalqen removes cookies and site storage only for all time (since: 0).');
  return plan;
}

export class ExtensionBrowserApis {
  private readingSeen: ReadingEntry[] | null = null;
  private sessionsSeen: string | null = null;

  constructor(
    private readonly host: BrowserApiHost,
    private readonly emit: (permission: string, name: ExtensionBridgeEvent, args: unknown[]) => void,
  ) {}

  call(
    namespace: string,
    method: string,
    args: unknown[],
    context: { seesUrls: boolean; tab(contents: WebContents): unknown },
  ): unknown {
    if (namespace === 'sessions') return this.sessions(method, args, context);
    if (namespace === 'topSites' && method === 'get') return topSites(this.host.history());
    if (namespace === 'readingList') return this.readingList(method, args);
    if (namespace === 'browsingData') return this.browsingData(method, args);
    throw new Error(`Unsupported ${namespace} method`);
  }

  sessionsChanged(): void {
    const ids = this.host
      .closedTabs()
      .map((tab) => tab.id)
      .join();
    const before = this.sessionsSeen;
    this.sessionsSeen = ids;
    if (before !== null && before !== ids) this.emit('sessions', 'sessions.onChanged', []);
  }

  readingListChanged(): void {
    const after = this.host.readingList.list();
    const before = this.readingSeen;
    this.readingSeen = after;
    if (before) for (const [name, args] of readingListChanges(before, after)) this.emit('readingList', name, args);
  }

  searchUrl(text: unknown): string {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Search text is required.');
    return this.host.searchUrl(text.slice(0, 2048));
  }

  private sessions(method: string, args: unknown[], context: { seesUrls: boolean; tab(c: WebContents): unknown }) {
    if (method === 'getRecentlyClosed') {
      const { maxResults } = details(args[0]);
      const max = typeof maxResults === 'number' ? maxResults : MAX_SESSION_RESULTS;
      return closedSessions(this.host.closedTabs(), context.seesUrls, max);
    }
    if (method === 'getDevices') return [];
    if (method === 'restore') {
      const id = args[0] === undefined || args[0] === null ? null : String(args[0]);
      if (id !== null && !this.host.closedTabs().some((tab) => tab.id === id))
        throw new Error(`Invalid session id: "${id}".`);
      const contents = this.host.reopenClosed(id);
      if (!contents) throw new Error('There are no recently closed sessions.');
      return { lastModified: Math.floor(Date.now() / 1000), tab: context.tab(contents) };
    }
    throw new Error('Unsupported sessions method');
  }

  private readingList(method: string, args: unknown[]) {
    const store = this.host.readingList;
    const { url: rawUrl, title, hasBeenRead } = details(args[0]);
    const url = rawUrl === undefined ? undefined : readingUrl(rawUrl);
    if (rawUrl !== undefined && !url) throw new Error('URL is not valid.');
    const entry = url ? store.list().find((item) => item.url === url) : undefined;
    if (method === 'query')
      return store
        .list()
        .filter(
          (item) =>
            (url === undefined || item.url === url) &&
            (title === undefined || item.title === title) &&
            (hasBeenRead === undefined || item.read === hasBeenRead),
        )
        .map(chromeReadingEntry);
    if (!url) throw new Error('URL is not valid.');
    let changed: boolean;
    if (method === 'addEntry') {
      if (entry) throw new Error('Duplicate URL.');
      if (typeof title !== 'string') throw new Error('Title is required.');
      changed = store.add(url, title);
      const added = store.list().find((item) => item.url === url);
      if (changed && added && hasBeenRead === true) changed = store.update(added.id, { read: true });
    } else if (!entry) throw new Error('URL not found.');
    else if (method === 'removeEntry') changed = store.remove(entry.id);
    else if (method === 'updateEntry')
      changed = store.update(entry.id, {
        ...(typeof title === 'string' && { title }),
        ...(typeof hasBeenRead === 'boolean' && { read: hasBeenRead }),
      });
    else throw new Error('Unsupported readingList method');
    if (!changed) throw new Error('The reading list could not be saved.');
    this.host.readingListChanged();
    return undefined;
  }

  private async browsingData(method: string, args: unknown[]) {
    if (method === 'settings')
      return {
        options: { since: 0 },
        dataToRemove: Object.fromEntries(DATA_TYPES.map((type) => [type, false])),
        dataRemovalPermitted: Object.fromEntries(DATA_TYPES.map((type) => [type, true])),
      };
    if (!method.startsWith('remove')) throw new Error('Unsupported browsingData method');
    const type = method === 'remove' ? null : method[6]!.toLowerCase() + method.slice(7);
    const plan = removalPlan(args[0], type ? { [type]: true } : args[1]);
    if (plan.history || plan.downloads)
      this.host.clearLibrary(plan.since, { history: plan.history, downloads: plan.downloads });
    if (plan.storages.length > 0) await this.host.clearStorage(plan.storages, plan.origins);
    if (plan.cache) await this.host.clearCache();
    return undefined;
  }
}

export async function pageMhtml(contents: WebContents): Promise<Uint8Array> {
  const file = path.join(os.tmpdir(), `yalqen-page-${randomUUID()}.mhtml`);
  try {
    await contents.savePage(file, 'MHTML');
    return new Uint8Array(await fs.readFile(file));
  } finally {
    await fs.rm(file, { force: true });
  }
}
