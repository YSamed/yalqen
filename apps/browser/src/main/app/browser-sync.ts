import { HISTORY_URL } from '../../shared/types.js';
import { DEFAULT_SPACE_ID } from '../../shared/workspaces.js';
import type { YalqenWindow } from '../window/window.js';
import type { Cipher } from '../privacy/passwords.js';
import type { WorkspaceStore } from '../library/workspaces.js';
import { isWebUrl, type HistoryStore } from '../library/history.js';
import { PhoneLink } from '../library/phone-link.js';
import { FolderSync, pinsOf, pinsWindow, samePins } from '../library/folder-sync.js';
import { SETTINGS_FILE_FORMAT, type SettingsStore, parseSettingsFile, withoutLocalKeys } from './settings.js';

interface BrowserSyncOptions {
  userData: string;
  cipher: Cipher;
  settings: Pick<SettingsStore, 'get'>;
  history: Pick<HistoryStore, 'between' | 'importVisits'>;
  workspaces: Pick<WorkspaceStore, 'syncedSpaces' | 'spaces' | 'applySyncedSpaces'>;
  windows: readonly YalqenWindow[];
  focusedFirst(): readonly YalqenWindow[];
  reloadPages(prefix: string): void;
  updateSettings(patch: unknown): void;
  workspacesChanged(): void;
}

export function createBrowserSync({
  userData,
  cipher,
  settings,
  history,
  workspaces,
  windows,
  focusedFirst,
  reloadPages,
  updateSettings,
  workspacesChanged,
}: BrowserSyncOptions) {
  // shortcut: only the first regular window's pins sync; a per-window pin set would need its own sync key.
  const isSharedWindow = (window: YalqenWindow) => !window.isPrivate && !window.isDeveloper && window.webApp === null;
  const syncWindow = () => windows.find(isSharedWindow) ?? null;
  const phoneLink: PhoneLink = new PhoneLink({
    directory: userData,
    cipher,
    folder: () => syncFolder(),
    visits: (after, until, limit) => history.between(after, until, limit),
    tabs: () => {
      const front = focusedFirst().find(isSharedWindow) ?? null;
      return windows.filter(isSharedWindow).flatMap((window) => {
        const saved = window.tabs.toSavedWindow();
        return saved.tabs
          .filter((tab) => isWebUrl(tab.url))
          .map(({ id, url, title }) =>
            window === front && id === saved.activeTabId ? { url, title, active: true as const } : { url, title },
          );
      });
    },
    importVisits: (visits) => {
      if (history.importVisits(visits) > 0) reloadPages(HISTORY_URL);
    },
    onLinkChange: () => folderSync.start(),
    onFile: () => folderSync.check(),
  });
  const syncFolder = (): string | null => settings.get().syncFolder ?? phoneLink.folder;
  const folderSync: FolderSync = new FolderSync({
    directory: userData,
    folder: syncFolder,
    collect: () => {
      const window = syncWindow();
      if (!window) return null;
      const { version: _version, ...values } = settings.get();
      const spaces = workspaces.syncedSpaces();
      const ids = [DEFAULT_SPACE_ID, ...spaces.map((space) => space.id)];
      return {
        settings: withoutLocalKeys(values),
        spaces,
        pins: Object.fromEntries(ids.map((id) => [id, pinsOf(window.tabs.toSavedWindow(id))])),
      };
    },
    apply: (state, removableSpaces) => {
      const window = syncWindow();
      if (!window) return false;
      const patch = parseSettingsFile(JSON.stringify({ format: SETTINGS_FILE_FORMAT, settings: state.settings }));
      if (patch) updateSettings(patch);
      if (workspaces.applySyncedSpaces(state.spaces, removableSpaces)) workspacesChanged();
      const known = new Set([DEFAULT_SPACE_ID, ...workspaces.spaces().map((space) => space.id)]);
      for (const [id, pins] of Object.entries(state.pins)) {
        if (!known.has(id) || samePins(pins, pinsOf(window.tabs.toSavedWindow(id)))) continue;
        const saved = pinsWindow(pins);
        if (saved) window.tabs.replacePins(saved, id);
      }
      return true;
    },
  });
  return { phoneLink, folderSync };
}
