import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MenuItemConstructorOptions } from 'electron';
import {
  canBookmark,
  menuTitle,
  type BookmarkStore,
  type ImportedBookmark,
  type ImportedBookmarkFolder,
} from './bookmarks.js';
import { isWebUrl, type HistoryStore, type ImportedVisit } from './history.js';
import { t } from '../../shared/i18n.js';
import type { BrowserImportResult } from '../../shared/types.js';
import type { WorkspaceStore } from './workspaces.js';

export interface ImportSource {
  label: string;
  file: string;
}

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

interface BrowserImporters {
  importBookmarks(file: string): Promise<BookmarkImportResult>;
  importHistory(file: string): Promise<HistoryImportResult>;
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

export interface HistoryImportResult {
  visits: number;
  skipped: number;
}

interface ChromiumHistoryRow {
  url?: unknown;
  title?: unknown;
  last_visit_time?: unknown;
}

type BrowserDirs = readonly (readonly [name: string, dir: string])[];

/** Where the browsers on this system keep their profiles, in the order the import screen lists them. */
export interface ImportPlace {
  base: string;
  dirs: BrowserDirs;
}

const MAC_DIRS: BrowserDirs = [
  ['Arc', 'Arc/User Data'],
  ['Dia', 'Dia/User Data'],
  ['Chrome', 'Google/Chrome'],
  ['Brave', 'BraveSoftware/Brave-Browser'],
  ['Edge', 'Microsoft Edge'],
  ['Firefox', 'Firefox'],
];
const WINDOWS_DIRS: BrowserDirs = [
  ['Arc', 'AppData/Local/Packages/TheBrowserCompany.Arc_ttt1ap7aakyb4/LocalCache/Local/Arc/User Data'],
  ['Chrome', 'AppData/Local/Google/Chrome/User Data'],
  ['Brave', 'AppData/Local/BraveSoftware/Brave-Browser/User Data'],
  ['Edge', 'AppData/Local/Microsoft/Edge/User Data'],
  ['Firefox', 'AppData/Roaming/Mozilla/Firefox'],
];
const LINUX_DIRS: BrowserDirs = [
  ['Chrome', '.config/google-chrome'],
  ['Brave', '.config/BraveSoftware/Brave-Browser'],
  ['Edge', '.config/microsoft-edge'],
  ['Firefox', '.mozilla/firefox'],
  ['Firefox', '.config/mozilla/firefox'],
  ['Firefox', 'snap/firefox/common/.mozilla/firefox'],
  ['Firefox', '.var/app/org.mozilla.firefox/.mozilla/firefox'],
];

// shortcut: a redirected AppData or XDG_CONFIG_HOME is not followed, read the variables if people report a missing browser.
export function importPlace(platform: string = process.platform, base?: string): ImportPlace {
  if (platform === 'win32') return { base: base ?? os.homedir(), dirs: WINDOWS_DIRS };
  if (platform === 'linux') return { base: base ?? os.homedir(), dirs: LINUX_DIRS };
  return { base: base ?? path.join(os.homedir(), 'Library/Application Support'), dirs: MAC_DIRS };
}

const CHROMIUM_BROWSERS = ['Chrome', 'Brave', 'Edge', 'Arc', 'Dia'];

const dirsOf = (place: ImportPlace, name: string): string[] =>
  place.dirs.filter(([label]) => label === name).map(([, dir]) => path.join(place.base, dir));

const PROFILE_DIR = /^(Default|Profile \d+)$/;
const CHROMIUM_ROOTS = ['bookmark_bar', 'other', 'synced'] as const;
const WEBKIT_EPOCH_OFFSET_MS = 11_644_473_600_000;
const FIREFOX_PLACES = 'places.sqlite';
const ARC_SIDEBAR = 'StorableSidebar.json';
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

interface FirefoxHistoryRow {
  url?: unknown;
  title?: unknown;
  last_visit_date?: unknown;
}

interface FirefoxProfile {
  name: string;
  dir: string;
}

function microsToUnixMs(value: unknown, epochOffsetMs: number): number | null {
  const micros =
    typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' ? Number(value) : 0;
  const ms = Math.floor(micros / 1000) - epochOffsetMs;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function webkitTimeToUnixMs(value: unknown): number | null {
  return microsToUnixMs(value, WEBKIT_EPOCH_OFFSET_MS);
}

export function firefoxTimeToUnixMs(value: unknown): number | null {
  return microsToUnixMs(value, 0);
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

export function chromiumProfiles(
  fileName: string,
  place = importPlace(),
  browsers: readonly string[] = CHROMIUM_BROWSERS,
): ImportSource[] {
  const roots = browsers.flatMap((browser) => dirsOf(place, browser).map((root) => ({ browser, root })));
  return roots.flatMap(({ browser, root }) => {
    let entries: string[];
    try {
      entries = fs.readdirSync(root);
    } catch {
      return [];
    }
    const profiles = entries
      .filter((entry) => PROFILE_DIR.test(entry) && fs.existsSync(path.join(root, entry, fileName)))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (profiles.length === 0) return [];
    const names = profileNames(root);
    return profiles.map((entry) => ({
      label: `${browser} — ${names[entry] ?? entry}`,
      file: path.join(root, entry, fileName),
    }));
  });
}

function profileNames(root: string): Record<string, string> {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8'));
    const cache: Record<string, { name?: unknown }> = state?.profile?.info_cache ?? {};
    const names: Record<string, string> = {};
    for (const [entry, info] of Object.entries(cache)) {
      if (typeof info?.name === 'string' && info.name.trim()) names[entry] = info.name.trim();
    }
    return names;
  } catch {
    return {};
  }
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

export function arcSidebarSources(place = importPlace()): ImportSource[] {
  // Arc for Windows is not confirmed to write this file in the same shape.
  if (place.dirs !== MAC_DIRS) return [];
  return dirsOf(place, 'Arc')
    .map((dir) => path.join(path.dirname(dir), ARC_SIDEBAR))
    .filter((file) => fs.existsSync(file))
    .map((file) => ({ label: `Arc — ${t('browserImport.arcSidebar')}`, file }));
}

export function isArcSidebar(file: string): boolean {
  return path.basename(file) === ARC_SIDEBAR;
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

export async function importBookmarkFile(
  store: BookmarkStore,
  file: string,
  workspaces?: WorkspaceStore,
): Promise<BookmarkImportResult> {
  if (isFirefoxPlaces(file)) return importFirefoxBookmarks(store, file);
  if (isArcSidebar(file)) return importArcSidebar(store, file, workspaces);
  const { readBookmarkFile, parseBookmarkHtml } = await import('./bookmark-html.js');
  const text = await readBookmarkFile(file);
  const parsed = text.trimStart().startsWith('<')
    ? await parseBookmarkHtml(text)
    : parseChromiumBookmarks(JSON.parse(text));
  const added = store.importBookmarks(parsed.bookmarks, parsed.folders);
  return { ...added, skipped: parsed.skipped + parsed.bookmarks.length - added.bookmarks };
}

// shortcut: an import writes in one go and stops the window for about a second at this size; import in parts to raise it.
export const MAX_IMPORTED_VISITS = 50_000;
const CHROMIUM_HISTORY_QUERY =
  'SELECT url, title, last_visit_time FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC, rowid';

type RowOrder = 'any' | 'newest-first';

export function parseChromiumHistory(rows: Iterable<ChromiumHistoryRow>, order: RowOrder = 'any'): ImportedVisit[] {
  return newestWebVisits(rows, (row) => webkitTimeToUnixMs(row.last_visit_time), order);
}

function newestWebVisits<Row extends { url?: unknown; title?: unknown }>(
  rows: Iterable<Row>,
  visitedAt: (row: Row) => number | null,
  sourceOrder: RowOrder,
): ImportedVisit[] {
  type Candidate = { visit: ImportedVisit; order: number };
  const newest: Candidate[] = [];
  const compare = (a: Candidate, b: Candidate) => a.visit.visitedAt - b.visit.visitedAt || b.order - a.order;
  const siftDown = (start: number): void => {
    let parent = start;
    for (;;) {
      const left = parent * 2 + 1;
      if (left >= newest.length) return;
      const right = left + 1;
      const child = right < newest.length && compare(newest[right], newest[left]) < 0 ? right : left;
      if (compare(newest[parent], newest[child]) <= 0) return;
      [newest[parent], newest[child]] = [newest[child], newest[parent]];
      parent = child;
    }
  };
  let heap = false;
  let order = 0;
  for (const row of rows) {
    if (sourceOrder === 'newest-first' && newest.length === MAX_IMPORTED_VISITS) break;
    const time = visitedAt(row);
    if (time === null) continue;
    if (newest.length === MAX_IMPORTED_VISITS) {
      if (!heap) {
        for (let index = Math.floor(newest.length / 2) - 1; index >= 0; index--) siftDown(index);
        heap = true;
      }
      if (time <= newest[0].visit.visitedAt) continue;
    }
    const url = typeof row.url === 'string' ? row.url : '';
    if (!isWebUrl(url)) continue;
    const candidate = {
      visit: { url, title: typeof row.title === 'string' ? row.title : '', visitedAt: time },
      order: order++,
    };
    if (newest.length < MAX_IMPORTED_VISITS) {
      newest.push(candidate);
      continue;
    }
    newest[0] = candidate;
    siftDown(0);
  }
  return newest.sort((a, b) => compare(b, a)).map(({ visit }) => visit);
}

async function querySqliteCopy<Result>(
  file: string,
  query: string,
  read: (rows: Iterable<Record<string, unknown>>) => Result,
): Promise<Result> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yalqen-sqlite-'));
  try {
    const copy = path.join(dir, 'source.sqlite');
    await fs.promises.copyFile(file, copy);
    for (const suffix of ['-wal', '-journal']) {
      await fs.promises.copyFile(file + suffix, copy + suffix).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- load SQLite only when importing
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(copy, { readBigInts: true });
    try {
      return read(db.prepare(query).iterate());
    } catch (error) {
      const errcode = (error as { errcode?: unknown } | null)?.errcode;
      throw errcode === 1 || errcode === 26 ? new SyntaxError('Unexpected database') : error;
    } finally {
      db.close();
    }
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

export async function importChromiumHistory(store: HistoryStore, file: string): Promise<HistoryImportResult> {
  const visits = await querySqliteCopy(file, CHROMIUM_HISTORY_QUERY, (rows) =>
    parseChromiumHistory(rows, 'newest-first'),
  );
  const added = store.importVisits(visits);
  return { visits: added, skipped: visits.length - added };
}

export function parseFirefoxProfiles(ini: string, root: string): FirefoxProfile[] {
  const profiles: Record<string, string>[] = [];
  let section: Record<string, string> | null = null;
  for (const line of ini.split(/\r?\n/).map((text) => text.trim())) {
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      section = /^Profile\d+$/.test(header[1]) ? {} : null;
      if (section) profiles.push(section);
    } else if (section && line.includes('=')) {
      const at = line.indexOf('=');
      section[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return profiles
    .filter((profile) => profile.Path)
    .map((profile) => ({
      name: profile.Name || path.basename(profile.Path),
      dir: profile.IsRelative === '1' ? path.join(root, profile.Path) : profile.Path,
    }));
}

export function firefoxProfiles(place = importPlace()): ImportSource[] {
  return dirsOf(place, 'Firefox').flatMap(firefoxProfilesIn);
}

function firefoxProfilesIn(root: string): ImportSource[] {
  let ini: string;
  try {
    ini = fs.readFileSync(path.join(root, 'profiles.ini'), 'utf8');
  } catch {
    return [];
  }
  return parseFirefoxProfiles(ini, root)
    .map(({ name, dir }) => ({ label: `Firefox — ${name}`, file: path.join(dir, FIREFOX_PLACES) }))
    .filter((source) => fs.existsSync(source.file));
}

export function isFirefoxPlaces(file: string): boolean {
  return path.basename(file) === FIREFOX_PLACES;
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

const FIREFOX_HISTORY_QUERY =
  'SELECT url, title, last_visit_date FROM moz_places WHERE hidden = 0 ORDER BY last_visit_date DESC, rowid';

export function parseFirefoxHistory(rows: Iterable<FirefoxHistoryRow>, order: RowOrder = 'any'): ImportedVisit[] {
  return newestWebVisits(rows, (row) => firefoxTimeToUnixMs(row.last_visit_date), order);
}

export async function importFirefoxHistory(store: HistoryStore, file: string): Promise<HistoryImportResult> {
  const visits = await querySqliteCopy(file, FIREFOX_HISTORY_QUERY, (rows) =>
    parseFirefoxHistory(rows, 'newest-first'),
  );
  const added = store.importVisits(visits);
  return { visits: added, skipped: visits.length - added };
}

export function importableBrowsers(place = importPlace()): string[] {
  const found = place.dirs.filter(([, dir]) => fs.existsSync(path.join(place.base, dir)));
  return [...new Set(found.map(([name]) => name))];
}

export async function importBrowser(
  name: string,
  importers: BrowserImporters,
  place = importPlace(),
): Promise<BrowserImportResult> {
  const result: BrowserImportResult = { bookmarks: 0, visits: 0, workspaces: 0, error: null };
  const attempt = async (kind: 'bookmarks' | 'history', read: () => Promise<void>): Promise<void> => {
    try {
      await read();
    } catch (error) {
      console.warn(`[import] could not read ${name} ${kind}:`, error);
      result.error ??= importErrorMessage(error, kind);
    }
  };
  const roots = dirsOf(place, name);
  if (roots.length === 0) return result;
  const root = roots.find((dir) => fs.existsSync(dir)) ?? roots[0];
  // macOS can refuse to list another app's folder; chromiumProfiles would report that as "no profiles".
  await attempt('bookmarks', async () => void (await fs.promises.readdir(root)));
  if (result.error) return result;
  const firefox = name === 'Firefox' ? firefoxProfiles(place) : null;
  const bookmarks = firefox ?? [
    ...chromiumProfiles('Bookmarks', place, [name]),
    ...(name === 'Arc' ? arcSidebarSources(place) : []),
  ];
  for (const { file } of bookmarks) {
    await attempt('bookmarks', async () => {
      const added = await importers.importBookmarks(file);
      result.bookmarks += added.bookmarks;
      result.workspaces += added.workspaces ?? 0;
    });
  }
  for (const { file } of firefox ?? chromiumProfiles('History', place, [name])) {
    await attempt('history', async () => {
      result.visits += (await importers.importHistory(file)).visits;
    });
  }
  return result;
}

export function historyImportMenu(
  sources: readonly ImportSource[],
  importFrom: (file?: string) => void,
): MenuItemConstructorOptions & { submenu: MenuItemConstructorOptions[] } {
  return {
    label: t('browserImport.historyMenu'),
    submenu: [
      ...sources.map((source): MenuItemConstructorOptions => ({
        label: menuTitle(source.label),
        click: () => importFrom(source.file),
      })),
      ...(sources.length > 0 ? [{ type: 'separator' as const }] : []),
      { label: t('browserImport.historyMenuFile'), click: () => importFrom() },
    ],
  };
}

export function importErrorMessage(
  error: unknown,
  kind: 'bookmarks' | 'history' = 'bookmarks',
  platform: string = process.platform,
): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOENT') {
    return t(kind === 'history' ? 'browserImport.historyNotFound' : 'browserImport.bookmarksNotFound');
  }
  const denied = code === 'EACCES' || code === 'EPERM';
  // The permission message points to macOS settings; elsewhere a running browser holding the file is the likely cause.
  if (denied && platform === 'darwin') return t('browserImport.noPermission');
  if (error instanceof SyntaxError) {
    return t(kind === 'history' ? 'browserImport.historyUnsupported' : 'browserImport.bookmarksUnsupported');
  }
  if (denied || code === 'EBUSY' || code === 'ERR_SQLITE_ERROR' || code === 'ERR_SOURCE_BUSY') {
    return t(kind === 'history' ? 'browserImport.historyUnreadable' : 'browserImport.bookmarksUnreadable');
  }
  return error instanceof Error ? error.message : String(error);
}
