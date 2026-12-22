import fs from 'node:fs';
import { canBookmark, type BookmarkStore, type ImportedBookmark, type ImportedBookmarkFolder } from './bookmarks.js';
import { firefoxTimeToUnixMs, querySqliteCopy, webkitTimeToUnixMs } from './browser-import-storage.js';
import { t } from '../../shared/i18n.js';
import type { WorkspaceStore } from './workspaces.js';

export interface ParsedBookmarks {
  bookmarks: ImportedBookmark[];
  folders: ImportedBookmarkFolder[];
  skipped: number;
}

export interface BookmarkImportResult {
  bookmarks: number;
  folders: number;
  skipped: number;
  workspaces?: number;
}

interface SpaceTab {
  url: string;
  title: string;
  group: string | null;
}

interface ImportedSpace {
  name: string;
  tabs: SpaceTab[];
}

interface ParsedArcSidebar extends ParsedBookmarks {
  spaces: ImportedSpace[];
}

const CHROMIUM_ROOTS = ['bookmark_bar', 'other', 'synced'] as const;
const FIREFOX_ROOTS = ['toolbar_____', 'menu________', 'unfiled_____', 'mobile______'] as const;
const FIREFOX_BOOKMARK = 1;
const FIREFOX_FOLDER = 2;

interface ChromiumNode {
  type?: unknown;
  name?: unknown;
  url?: unknown;
  date_added?: unknown;
  children?: unknown;
}

interface FirefoxBookmarkRow {
  id?: unknown;
  type?: unknown;
  parent?: unknown;
  title?: unknown;
  guid?: unknown;
  dateAdded?: unknown;
  url?: unknown;
}

function folderTitle(segments: readonly string[]): string | null {
  return (
    segments
      .map((segment) => segment.trim())
      .filter(Boolean)
      .join(' / ') || null
  );
}

function bookmarkCollector() {
  const parsed: ParsedBookmarks = { bookmarks: [], folders: [], skipped: 0 };
  const seen = new Set<string>();
  return {
    parsed,
    add(title: string, url: unknown, folders: readonly string[], createdAt: number | null): void {
      if (typeof url !== 'string' || !canBookmark(url) || seen.has(url)) {
        parsed.skipped++;
        return;
      }
      seen.add(url);
      parsed.bookmarks.push({
        title,
        url,
        folder: folderTitle(folders),
        folderPath: folders.filter((segment) => segment.trim()),
        createdAt,
      });
    },
    addFolder(parents: readonly string[], title: string, createdAt: number | null): string[] {
      const path = [...parents, title.trim() || t('bookmarks.newFolder')];
      parsed.folders.push({ title: path.join(' / '), path, createdAt });
      return path;
    },
  };
}

export function saveBookmarks(
  store: BookmarkStore,
  { bookmarks, folders, skipped }: ParsedBookmarks,
): BookmarkImportResult {
  const added = store.importBookmarks(bookmarks, folders);
  return { ...added, skipped: skipped + bookmarks.length - added.bookmarks };
}

export function parseChromiumBookmarks(data: unknown): ParsedBookmarks {
  const roots = (data as { roots?: unknown } | null)?.roots;
  if (!roots || typeof roots !== 'object') throw new SyntaxError('Not a Chromium bookmarks file');
  const { parsed, add, addFolder } = bookmarkCollector();
  const walk = (nodes: unknown, folders: readonly string[]): void => {
    if (!Array.isArray(nodes) || folders.length >= 128) return;
    for (const node of nodes as (ChromiumNode | null)[]) {
      const name = typeof node?.name === 'string' ? node.name : '';
      if (node?.type === 'folder') {
        if (folders.length < 127) walk(node.children, addFolder(folders, name, webkitTimeToUnixMs(node.date_added)));
      } else if (node?.type === 'url') {
        add(name, node.url, folders, webkitTimeToUnixMs(node.date_added));
      }
    }
  };
  for (const root of CHROMIUM_ROOTS) walk((roots as Record<string, ChromiumNode | undefined>)[root]?.children, []);
  return parsed;
}

interface ArcItem {
  id?: unknown;
  parentID?: unknown;
  childrenIds?: unknown;
  title?: unknown;
  data?: { tab?: { savedTitle?: unknown; savedURL?: unknown } | null; list?: unknown } | null;
}

interface ArcSpace {
  title?: unknown;
  containerIDs?: unknown;
  newContainerIDs?: unknown;
}

function idAfter(list: unknown, matches: (entry: unknown) => boolean): string[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry, index) =>
    matches(entry) && typeof list[index + 1] === 'string' ? [list[index + 1] as string] : [],
  );
}

const isPinnedMarker = (entry: unknown) =>
  entry === 'pinned' || (typeof entry === 'object' && entry !== null && 'pinned' in entry);
const isProfileMarker = (entry: unknown) => typeof entry === 'object' && entry !== null;

export function parseArcSidebar(data: unknown): ParsedArcSidebar {
  const containers = (data as { sidebar?: { containers?: unknown } } | null)?.sidebar?.containers;
  type Container = { global?: unknown; items?: unknown; spaces?: unknown; topAppsContainerIDs?: unknown } | null;
  const list: Container[] = Array.isArray(containers) ? containers : [];
  const global = list.findIndex((entry) => entry?.global !== undefined);
  const sidebar = (entry: Container) => Array.isArray(entry?.items) && Array.isArray(entry?.spaces);
  const container = global >= 0 && sidebar(list[global + 1]) ? list[global + 1] : list.find(sidebar);
  if (!container) throw new SyntaxError('Not an Arc sidebar file');
  const items = new Map<string, ArcItem>();
  for (const item of container.items as unknown[]) {
    if (item && typeof item === 'object' && typeof (item as ArcItem).id === 'string') {
      items.set((item as ArcItem).id as string, item as ArcItem);
    }
  }
  const childrenOf = (id: string): ArcItem[] => {
    const listed = items.get(id)?.childrenIds;
    const children = Array.isArray(listed) ? listed.flatMap((child) => items.get(String(child)) ?? []) : [];
    return children.length > 0 ? children : [...items.values()].filter((item) => item.parentID === id);
  };
  const { parsed, add, addFolder } = bookmarkCollector();
  const visited = new Set<string>();
  const spaces: ImportedSpace[] = [];
  let space: Map<string, SpaceTab> | null = null;
  const walk = (id: string, folders: readonly string[]): void => {
    if (visited.has(id) || folders.length >= 128) return;
    visited.add(id);
    for (const item of childrenOf(id)) {
      const title = typeof item.title === 'string' ? item.title : '';
      const tab = item.data?.tab;
      if (tab) {
        const url = typeof tab.savedURL === 'string' ? tab.savedURL : '';
        const tabTitle = title || (typeof tab.savedTitle === 'string' ? tab.savedTitle : '');
        if (space && canBookmark(url) && !space.has(url)) {
          space.set(url, { url, title: tabTitle, group: folders[1] ?? null });
        }
        add(tabTitle, url, folders, null);
      } else if (item.data?.list === undefined) {
        walk(item.id as string, folders);
      } else if (folders.length < 127) {
        walk(item.id as string, addFolder(folders, title, null));
      }
    }
  };
  const addRoot = (id: string, title: string, own: Map<string, SpaceTab> | null = null) => {
    space = own;
    walk(id, addFolder([], title, null));
    space = null;
  };
  let unnamed = 0;
  for (const arcSpace of container.spaces as (ArcSpace | string | null)[]) {
    if (!arcSpace || typeof arcSpace !== 'object') continue;
    const name =
      typeof arcSpace.title === 'string' && arcSpace.title.trim()
        ? arcSpace.title.trim()
        : t('browserImport.arcSpace', { n: ++unnamed });
    const own = new Map<string, SpaceTab>();
    for (const id of idAfter(arcSpace.newContainerIDs ?? arcSpace.containerIDs, isPinnedMarker)) addRoot(id, name, own);
    if (own.size > 0) spaces.push({ name, tabs: [...own.values()] });
  }
  for (const id of idAfter(container.topAppsContainerIDs, isProfileMarker)) {
    addRoot(id, t('browserImport.arcFavorites'));
  }
  return { ...parsed, spaces };
}

function saveSpaces(workspaces: WorkspaceStore, spaces: readonly ImportedSpace[]): number {
  return spaces.filter(({ name, tabs }) =>
    workspaces.save(name.slice(0, 80), {
      activeTabId: null,
      tabs: tabs.slice(0, 200).map((tab, index) => ({
        id: String(index),
        url: tab.url,
        title: tab.title || tab.url,
        faviconUrl: null,
        pinnedUrl: tab.url,
        group: tab.group,
        history: null,
      })),
    }),
  ).length;
}

export async function importArcSidebar(
  store: BookmarkStore,
  file: string,
  workspaces?: WorkspaceStore,
): Promise<BookmarkImportResult> {
  const text = await fs.promises.readFile(file, 'utf8');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Arc sidebar file is incomplete'), { code: 'ERR_SOURCE_BUSY' });
  }
  const parsed = parseArcSidebar(data);
  return { ...saveBookmarks(store, parsed), workspaces: workspaces ? saveSpaces(workspaces, parsed.spaces) : 0 };
}

const FIREFOX_BOOKMARKS_QUERY = `SELECT b.id, b.type, b.parent, b.title, b.guid, b.dateAdded, p.url
  FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk ORDER BY b.parent, b.position`;

export function parseFirefoxBookmarks(rows: readonly FirefoxBookmarkRow[]): ParsedBookmarks {
  const children = Map.groupBy(rows, (row) => String(row.parent));
  const { parsed, add, addFolder } = bookmarkCollector();
  const visited = new Set<string>();
  const walk = (id: string, folders: readonly string[]): void => {
    if (visited.has(id) || folders.length >= 128) return;
    visited.add(id);
    for (const row of children.get(id) ?? []) {
      const title = typeof row.title === 'string' ? row.title : '';
      const type = Number(row.type);
      if (type === FIREFOX_FOLDER) {
        if (folders.length < 127) walk(String(row.id), addFolder(folders, title, firefoxTimeToUnixMs(row.dateAdded)));
      } else if (type === FIREFOX_BOOKMARK) {
        add(title, row.url, folders, firefoxTimeToUnixMs(row.dateAdded));
      }
    }
  };
  for (const guid of FIREFOX_ROOTS) {
    const root = rows.find((row) => row.guid === guid);
    if (root) walk(String(root.id), []);
  }
  return parsed;
}

export async function importFirefoxBookmarks(store: BookmarkStore, file: string): Promise<BookmarkImportResult> {
  return saveBookmarks(
    store,
    await querySqliteCopy(file, FIREFOX_BOOKMARKS_QUERY, (rows) => parseFirefoxBookmarks([...rows])),
  );
}
