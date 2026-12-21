import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MenuItemConstructorOptions } from 'electron';
import { menuTitle, type BookmarkStore } from './bookmarks.js';
import {
  importArcSidebar,
  importFirefoxBookmarks,
  parseChromiumBookmarks,
  type BookmarkImportResult,
} from './bookmark-import.js';
import type { HistoryImportResult } from './history-import.js';
import { t } from '../../shared/i18n.js';
import type { BrowserImportResult } from '../../shared/types.js';
import type { WorkspaceStore } from './workspaces.js';

export { firefoxTimeToUnixMs, webkitTimeToUnixMs } from './browser-import-storage.js';
export {
  importArcSidebar,
  importFirefoxBookmarks,
  parseArcSidebar,
  parseChromiumBookmarks,
  parseFirefoxBookmarks,
  type BookmarkImportResult,
} from './bookmark-import.js';
export {
  MAX_IMPORTED_VISITS,
  importChromiumHistory,
  importFirefoxHistory,
  parseChromiumHistory,
  parseFirefoxHistory,
  type HistoryImportResult,
} from './history-import.js';

export interface ImportSource {
  label: string;
  file: string;
}

interface BrowserImporters {
  importBookmarks(file: string): Promise<BookmarkImportResult>;
  importHistory(file: string): Promise<HistoryImportResult>;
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
const FIREFOX_PLACES = 'places.sqlite';
const ARC_SIDEBAR = 'StorableSidebar.json';
interface FirefoxProfile {
  name: string;
  dir: string;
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
