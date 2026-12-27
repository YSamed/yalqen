import type { Session } from 'electron';
import { LAZY_SAVE_DELAY_MS } from '../storage/json-file.js';
import type { SavedSession, SavedWindow, SessionStore } from '../tabs/persistence.js';
import type { SharedTabs } from '../tabs/shared-tabs.js';
import type { TabManager } from '../tabs/tabs.js';
import type { MainWindow } from '../window/main-window.js';
import type { SettingsWindow } from '../window/settings-window.js';
import type { AppContext, YalqenWindow } from '../window/window.js';
import type { QuitController } from './quit.js';
import { forgetSessionData } from './sessions.js';
import type { WindowRegistry } from './window-registry.js';

interface WindowLifecycleOptions {
  registry: WindowRegistry;
  sharedTabs: SharedTabs<TabManager>;
  quit: QuitController;
  store: Pick<SessionStore, 'scheduleSave'>;
  settingsWindow: Pick<SettingsWindow, 'close'>;
  developer: Session;
  openWindow: AppContext['openWindow'];
  mainWindow: Pick<MainWindow<YalqenWindow>, 'is' | 'closing'>;
  savedWindow(window: YalqenWindow): SavedWindow;
  sessionSnapshot(): SavedSession;
  forgetPrivateData(): void;
  onSaved(): void;
  onFocus(): void;
}

// Saves the session as windows and tabs change, and forgets private and developer data with their last tab.
export function createWindowLifecycle({
  registry,
  sharedTabs,
  quit,
  store,
  settingsWindow,
  developer,
  openWindow,
  mainWindow,
  savedWindow,
  sessionSnapshot,
  forgetPrivateData,
  onSaved,
  onFocus,
}: WindowLifecycleOptions): Pick<
  AppContext,
  | 'switchProfile'
  | 'onWindowChange'
  | 'sessionChanged'
  | 'sharedTabActivity'
  | 'onPrivateTabsClosed'
  | 'onDeveloperTabsClosed'
  | 'onWindowFocus'
  | 'onWindowClosing'
  | 'onWindowClosed'
> {
  const { windows } = registry;
  const developerTabsLeft = () => windows.some((window) => window.isDeveloper || window.tabs.hasDeveloperTabs);
  return {
    switchProfile: (profile, from) => {
      const target = [...windows].reverse().find((window) => window.profile === profile);
      if (target) target.focus();
      else openWindow({ developer: profile === 'developer', isPrivate: profile === 'private', from });
    },
    onWindowChange: (persist, window) => {
      if (persist) sharedTabs.changed(window.tabs);
      if (persist && !quit.isQuitting) {
        store.scheduleSave(sessionSnapshot, persist === 'lazy' ? LAZY_SAVE_DELAY_MS : undefined);
        onSaved();
      }
    },
    sessionChanged: () => {
      if (!quit.isQuitting) store.scheduleSave(sessionSnapshot);
    },
    sharedTabActivity: (window, link) => sharedTabs.activityOf(window.tabs, link),
    onPrivateTabsClosed: () => {
      if (!windows.some((window) => window.tabs.hasPrivateTabs)) forgetPrivateData();
    },
    onDeveloperTabsClosed: () => {
      if (!developerTabsLeft()) forgetSessionData(developer);
    },
    onWindowFocus: (window) => {
      registry.setCurrent(window);
      onFocus();
    },
    onWindowClosing: (window) => {
      if (quit.isQuitting) return;
      if (windows.length === 1) {
        quit.lastWindowClosing();
        return;
      }
      registry.remove(window);
      if (mainWindow.is(window)) mainWindow.closing(window, savedWindow(window));
      store.scheduleSave(sessionSnapshot);
    },
    onWindowClosed: (window) => {
      registry.closed(window);
      if (window.isDeveloper && !developerTabsLeft()) forgetSessionData(developer);
      if (!windows.length) settingsWindow.close();
    },
  };
}
