import { Menu, type BaseWindow, type Session, type WebContents } from 'electron';
import { HISTORY_URL, NEW_TAB_URL, type ClearDataRequest } from '../../shared/types.js';
import { DEFAULT_SPACE_ID } from '../../shared/workspaces.js';
import { importMenu, runBookmarksCommand } from '../library/bookmarks.js';
import {
  arcSidebarSources,
  chromiumProfiles,
  firefoxProfiles,
  importableBrowsers,
  importBookmarkFile,
  importChromiumHistory,
  importFirefoxHistory,
  isFirefoxPlaces,
} from '../library/browser-import.js';
import { clearSince } from '../library/clear-data.js';
import type { DownloadStore } from '../library/downloads.js';
import type { WorkspaceStore } from '../library/workspaces.js';
import { clearLocalPages } from '../pages/local-page-gate.js';
import type { StorageOrigins } from '../privacy/site-storage.js';
import type { ClosedTabStore } from '../tabs/closed-tabs.js';
import type { SessionStore } from '../tabs/persistence.js';
import { importBookmarksWithDialog, importHistoryWithDialog } from '../window/import-dialogs.js';
import type { ImportScreen } from '../window/import-screen.js';
import type { AppContext } from '../window/window.js';
import type { createProfileAccess } from './profile-access.js';
import type { WindowRegistry } from './window-registry.js';

type LibraryContext = Pick<
  AppContext,
  'toggleBookmark' | 'bookmarkTabs' | 'runBookmarksCommand' | 'importBookmarks' | 'importHistory'
>;

interface LibraryActionOptions {
  libraryForSpace: ReturnType<typeof createProfileAccess>['libraryForSpace'];
  workspaces: WorkspaceStore;
  reloadPages: WindowRegistry['reloadPages'];
  bookmarksChanged(): void;
  workspacesChanged(): void;
}

// What the windows can do with the bookmarks and history of a space.
export function createLibraryActions({
  libraryForSpace,
  workspaces,
  reloadPages,
  bookmarksChanged,
  workspacesChanged,
}: LibraryActionOptions): LibraryContext {
  return {
    toggleBookmark: (url, title, space) => {
      const { bookmarks } = libraryForSpace(space);
      const existing = bookmarks.find(url);
      if (existing) bookmarks.remove(existing.id);
      else bookmarks.add(url, title);
      bookmarksChanged();
    },
    bookmarkTabs: (tabs, space) => {
      const { bookmarks } = libraryForSpace(space);
      for (const { url, title } of tabs) if (!bookmarks.has(url)) bookmarks.add(url, title);
      bookmarksChanged();
    },
    runBookmarksCommand: (command, params, space) => {
      if (runBookmarksCommand(libraryForSpace(space).bookmarks, command, params)) bookmarksChanged();
    },
    importBookmarks: async (file, space) => {
      const result = await importBookmarkFile(libraryForSpace(space).bookmarks, file, workspaces);
      if (result.bookmarks > 0 || result.folders > 0) bookmarksChanged();
      if (result.workspaces) workspacesChanged();
      return result;
    },
    importHistory: async (file, space) => {
      const { history } = libraryForSpace(space);
      const result = await (isFirefoxPlaces(file) ? importFirefoxHistory : importChromiumHistory)(history, file);
      if (result.visits > 0) reloadPages(HISTORY_URL);
      return result;
    },
  };
}

interface ClearDataOptions {
  knownLibraries: ReturnType<typeof createProfileAccess>['knownLibraries'];
  closedTabStore: Pick<ClosedTabStore, 'clearSince'>;
  store: Pick<SessionStore, 'forgetCopies'>;
  downloads: Pick<DownloadStore, 'removeSince'>;
  storageOrigins: Pick<StorageOrigins, 'clear'>;
  reloadPages: WindowRegistry['reloadPages'];
  forgetClosedWindow(): void;
  downloadsChanged(): void;
  regularSessions(): Session[];
}

export function createDataClearing({
  knownLibraries,
  closedTabStore,
  store,
  downloads,
  storageOrigins,
  reloadPages,
  forgetClosedWindow,
  downloadsChanged,
  regularSessions,
}: ClearDataOptions) {
  const clearLibrary = (since: number, request: { history: boolean; downloads: boolean }): void => {
    if (request.history) {
      for (const library of knownLibraries()) library.history.clearSince(since);
      closedTabStore.clearSince(since);
      forgetClosedWindow();
      store.forgetCopies();
      reloadPages(HISTORY_URL);
      reloadPages(NEW_TAB_URL);
    }
    if (request.downloads) {
      downloads.removeSince(since);
      downloadsChanged();
    }
  };
  const clearData = async (request: ClearDataRequest): Promise<void> => {
    clearLibrary(clearSince(request.range, Date.now()), request);
    const regular = regularSessions();
    if (request.siteData) {
      await Promise.all(regular.map((browsing) => browsing.clearStorageData()));
      storageOrigins.clear();
      clearLocalPages();
    }
    if (request.cache) await Promise.all(regular.map((browsing) => browsing.clearCache()));
  };
  return { clearLibrary, clearData };
}

interface ImportOptions extends Pick<LibraryContext, 'importBookmarks' | 'importHistory'> {
  importScreen: Pick<ImportScreen, 'open'>;
  windowOf: WindowRegistry['windowOf'];
  settingsParent(contents: WebContents): BaseWindow | undefined;
}

// The import choices a settings page opens over its own window.
export function createImportChoices({
  importBookmarks,
  importHistory,
  importScreen,
  windowOf,
  settingsParent,
}: ImportOptions) {
  const parentOf = (contents: WebContents) => settingsParent(contents) ?? windowOf(contents)?.window;
  const showImportMenu = (kind: 'bookmarks' | 'history', contents: WebContents): void => {
    const window = parentOf(contents);
    if (!window) return;
    const firefox = firefoxProfiles();
    const space = windowOf(contents)?.tabs.activeSpaceId ?? DEFAULT_SPACE_ID;
    const menu =
      kind === 'bookmarks'
        ? importMenu(
            kind,
            [...chromiumProfiles('Bookmarks'), ...arcSidebarSources(), ...firefox],
            (file) => void importBookmarksWithDialog(window, (source) => importBookmarks(source, space), file),
          )
        : importMenu(
            kind,
            [...chromiumProfiles('History'), ...firefox],
            (file) => void importHistoryWithDialog(window, (source) => importHistory(source, space), file),
          );
    Menu.buildFromTemplate(menu.submenu).popup({ window });
  };
  const showImportScreen = async (contents: WebContents): Promise<void> => {
    const window = parentOf(contents);
    const browsers = importableBrowsers();
    if (browsers.length === 0) showImportMenu('bookmarks', contents);
    else if (window) await importScreen.open(window, browsers, contents);
  };
  return { showImportMenu, showImportScreen };
}
