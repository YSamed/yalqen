import type { ClearStorageDataOptions, Session } from 'electron';
import { buildSearchUrl, type SearchEngine } from '../address-bar/search.js';
import type { ExtensionBridge } from '../extensions/extension-bridge.js';
import type { DownloadManager } from '../library/download-manager.js';
import type { createDataClearing } from './library-actions.js';
import type { createPrivacyServices } from './privacy-services.js';
import type { openStores } from './stores.js';
import type { WindowRegistry } from './window-registry.js';

interface ExtensionServiceOptions {
  extensionBridge: ExtensionBridge;
  daily: Session;
  stores: Pick<ReturnType<typeof openStores>, 'history' | 'bookmarks' | 'downloads' | 'readingList' | 'closedTabStore'>;
  downloadManager: DownloadManager;
  privacyServices: Pick<ReturnType<typeof createPrivacyServices>, 'host'>;
  mainWindow: WindowRegistry['mainWindow'];
  clearLibrary: ReturnType<typeof createDataClearing>['clearLibrary'];
  bookmarksChanged(): void;
  readingListChanged(): void;
  searchEngine(): SearchEngine;
}

// Gives the extension bridge the browser data that chrome.* APIs read and change.
export function connectExtensionServices({
  extensionBridge,
  daily,
  stores: { history, bookmarks, downloads, readingList, closedTabStore },
  downloadManager,
  privacyServices,
  mainWindow,
  clearLibrary,
  bookmarksChanged,
  readingListChanged,
  searchEngine,
}: ExtensionServiceOptions): void {
  const closedTabs = closedTabStore.tabs;
  extensionBridge.attachLibrary({ history, bookmarks, downloads, downloadManager, bookmarksChanged });
  closedTabStore.onChange = () => extensionBridge.sessionsChanged();
  extensionBridge.attachBrowserApis({
    closedTabs: () => closedTabs,
    reopenClosed: (id) => {
      const window = mainWindow();
      const before = closedTabs.length;
      window?.tabs.reopenClosed(id ?? undefined);
      return window && closedTabs.length < before ? window.tabs.activeContents() : null;
    },
    topSites: (limit) => history.topPages(limit),
    readingList,
    readingListChanged,
    searchUrl: (text) => buildSearchUrl(searchEngine(), text),
    clearLibrary: (since, kinds) => clearLibrary(since, kinds),
    clearCache: () => daily.clearCache(),
    clearStorage: async (storages, origins) =>
      void (await Promise.all(
        (origins ?? [undefined]).map((origin) =>
          daily.clearStorageData({ storages: storages as ClearStorageDataOptions['storages'], origin }),
        ),
      )),
  });
  extensionBridge.attachPrivacy(privacyServices.host);
}
