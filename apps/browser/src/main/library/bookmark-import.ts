import fs from 'node:fs';
import { canBookmark, type BookmarkStore, type ImportedBookmark, type ImportedBookmarkFolder } from './bookmarks.js';
import { firefoxTimeToUnixMs, querySqliteCopy, webkitTimeToUnixMs } from './browser-import-storage.js';
import { t } from '../../shared/i18n.js';
import type { WorkspaceStore } from './workspaces.js';

interface ParsedBookmarks {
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

export function parseChromiumBookmarks(data: unknown): ParsedBookmarks {
  const roots = (data as { roots?: unknown } | null)?.roots;
  if (!roots || typeof roots !== 'object') throw new SyntaxError('Not a Chromium bookmarks file');
  const bookmarks: ImportedBookmark[] = [];
  const importedFolders: ImportedBookmarkFolder[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  const walk = (nodes: unknown, folders: readonly string[]): void => {
    if (!Array.isArray(nodes) || folders.length >= 128) return;
    for (const node of nodes as (ChromiumNode | null)[]) {
      const name = typeof node?.name === 'string' ? node.name : '';
      if (node?.type === 'folder') {
        if (folders.length >= 127) continue;
        const segments = [...folders, name.trim() || t('bookmarks.newFolder')];
        importedFolders.push({
          title: segments.join(' / '),
          path: segments,
          createdAt: webkitTimeToUnixMs(node.date_added),
        });
        walk(node.children, segments);
      } else if (node?.type === 'url') {
        const url = typeof node.url === 'string' ? node.url : '';
        if (!canBookmark(url) || seen.has(url)) {
          skipped++;
          continue;
        }
        seen.add(url);
        bookmarks.push({
          title: name,
          url,
          folder: folderTitle(folders),
          folderPath: folders.filter((segment) => segment.trim()),
          createdAt: webkitTimeToUnixMs(node.date_added),
        });
      }
    }
  };
  for (const root of CHROMIUM_ROOTS) walk((roots as Record<string, ChromiumNode | undefined>)[root]?.children, []);
  return { bookmarks, folders: importedFolders, skipped };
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
  const bookmarks: ImportedBookmark[] = [];
  const importedFolders: ImportedBookmarkFolder[] = [];
  const seen = new Set<string>();
  const visited = new Set<string>();
  const spaces: ImportedSpace[] = [];
  let space: Map<string, SpaceTab> | null = null;
  let skipped = 0;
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
        if (!canBookmark(url) || seen.has(url)) {
          skipped++;
          continue;
        }
        seen.add(url);
        bookmarks.push({
          title: tabTitle,
          url,
          folder: folderTitle(folders),
          folderPath: folders.filter((segment) => segment.trim()),
          createdAt: null,
        });
      } else if (item.data?.list === undefined) {
        walk(item.id as string, folders);
      } else if (folders.length < 127) {
        const segments = [...folders, title.trim() || t('bookmarks.newFolder')];
        importedFolders.push({ title: segments.join(' / '), path: segments, createdAt: null });
        walk(item.id as string, segments);
      }
    }
  };
  const addRoot = (id: string, title: string, own: Map<string, SpaceTab> | null = null) => {
    importedFolders.push({ title, path: [title], createdAt: null });
    space = own;
    walk(id, [title]);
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
  return { bookmarks, folders: importedFolders, skipped, spaces };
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
  const added = store.importBookmarks(parsed.bookmarks, parsed.folders);
  return {
    ...added,
    skipped: parsed.skipped + parsed.bookmarks.length - added.bookmarks,
    workspaces: workspaces ? saveSpaces(workspaces, parsed.spaces) : 0,
  };
}

const FIREFOX_BOOKMARKS_QUERY = `SELECT b.id, b.type, b.parent, b.title, b.guid, b.dateAdded, p.url
  FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk ORDER BY b.parent, b.position`;

export function parseFirefoxBookmarks(rows: readonly FirefoxBookmarkRow[]): ParsedBookmarks {
  const children = new Map<string, FirefoxBookmarkRow[]>();
  for (const row of rows) {
    const siblings = children.get(String(row.parent));
    if (siblings) siblings.push(row);
    else children.set(String(row.parent), [row]);
  }
  const bookmarks: ImportedBookmark[] = [];
  const importedFolders: ImportedBookmarkFolder[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  const visited = new Set<string>();
  const walk = (id: string, folders: readonly string[]): void => {
    if (visited.has(id) || folders.length >= 128) return;
    visited.add(id);
    for (const row of children.get(id) ?? []) {
      const title = typeof row.title === 'string' ? row.title : '';
      const type = Number(row.type);
      if (type === FIREFOX_FOLDER) {
        if (folders.length >= 127) continue;
        const segments = [...folders, title.trim() || t('bookmarks.newFolder')];
        importedFolders.push({
          title: segments.join(' / '),
          path: segments,
          createdAt: firefoxTimeToUnixMs(row.dateAdded),
        });
        walk(String(row.id), segments);
      } else if (type === FIREFOX_BOOKMARK) {
        const url = typeof row.url === 'string' ? row.url : '';
        if (!canBookmark(url) || seen.has(url)) {
          skipped++;
          continue;
        }
        seen.add(url);
        bookmarks.push({
          title,
          url,
          folder: folderTitle(folders),
          folderPath: folders.filter((segment) => segment.trim()),
          createdAt: firefoxTimeToUnixMs(row.dateAdded),
        });
      }
    }
  };
  for (const guid of FIREFOX_ROOTS) {
    const root = rows.find((row) => row.guid === guid);
    if (root) walk(String(root.id), []);
  }
  return { bookmarks, folders: importedFolders, skipped };
}

export async function importFirefoxBookmarks(store: BookmarkStore, file: string): Promise<BookmarkImportResult> {
  const parsed = await querySqliteCopy(file, FIREFOX_BOOKMARKS_QUERY, (rows) => parseFirefoxBookmarks([...rows]));
  const added = store.importBookmarks(parsed.bookmarks, parsed.folders);
  return { ...added, skipped: parsed.skipped + parsed.bookmarks.length - added.bookmarks };
}
