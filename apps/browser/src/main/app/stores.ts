import { ChatPreferenceStore } from '../agent-bridge/chat-preferences.js';
import { RequestRuleStore } from '../devtools/request-rules.js';
import { BookmarkStore } from '../library/bookmarks.js';
import { BoostStore } from '../library/boosts.js';
import { DownloadStore } from '../library/downloads.js';
import { EaselStore } from '../library/easels.js';
import { FavoriteStore } from '../library/favorites.js';
import { HistoryStore } from '../library/history.js';
import { LiveFolderStore } from '../library/live-folders.js';
import { ReadingListStore } from '../library/reading-list.js';
import { WebAppStore } from '../library/web-apps.js';
import { ReaderStore } from '../pages/reader-store.js';
import { AutofillStore } from '../privacy/autofill.js';
import { safeStorageCipher } from '../privacy/password-handlers.js';
import { PasswordStore } from '../privacy/passwords.js';
import { PermissionStore } from '../privacy/permissions.js';
import { ProfileStores } from '../privacy/profile-stores.js';
import { StorageOrigins } from '../privacy/site-storage.js';
import { ClosedTabStore } from '../tabs/closed-tabs.js';
import { SessionStore } from '../tabs/persistence.js';
import { ZoomStore } from '../tabs/zoom.js';
import { RepoPrompt } from './repo-prompt.js';
import type { SettingsStore } from './settings.js';
import { WhatsNewLog } from './whats-new-log.js';

// The files of one persistent profile that need nothing but its folder and settings.
export function openStores(userData: string, settings: Pick<SettingsStore, 'get'>) {
  const historyMonths = () => settings.get().historyMonths;
  const history = new HistoryStore(userData, historyMonths);
  const bookmarks = new BookmarkStore(userData);
  const readingList = new ReadingListStore(userData);
  const permissions = new PermissionStore(userData);
  const passwords = new PasswordStore(userData, safeStorageCipher);
  const autofill = new AutofillStore(userData, safeStorageCipher);
  return {
    history,
    bookmarks,
    readingList,
    profileStores: new ProfileStores(
      userData,
      safeStorageCipher,
      { passwords, autofill, permissions, history, bookmarks, readingList },
      historyMonths,
    ),
    repoPrompt: new RepoPrompt(userData),
    chatPreferences: new ChatPreferenceStore(userData),
    downloads: new DownloadStore(userData),
    favorites: new FavoriteStore(userData),
    liveFolders: new LiveFolderStore(userData),
    webAppStore: new WebAppStore(userData),
    sessionStore: new SessionStore(userData),
    reader: new ReaderStore(userData),
    zoom: new ZoomStore(userData, () => settings.get().defaultZoom),
    requestRules: new RequestRuleStore(userData),
    closedTabStore: new ClosedTabStore(userData),
    boostStore: new BoostStore(userData),
    easelStore: new EaselStore(userData),
    storageOrigins: new StorageOrigins(userData),
    whatsNewLog: new WhatsNewLog(userData),
  };
}

// Writes what the delayed saves still hold back; the stores left out write every change at once.
export function saveStores(stores: ReturnType<typeof openStores>): void {
  stores.storageOrigins.saveNow();
  stores.repoPrompt.saveNow();
  stores.chatPreferences.saveNow();
  stores.downloads.saveNow();
  stores.liveFolders.saveNow();
  stores.zoom.saveNow();
  stores.reader.saveNow();
  stores.profileStores.saveAll();
  stores.closedTabStore.saveNow();
  stores.requestRules.saveNow();
}
