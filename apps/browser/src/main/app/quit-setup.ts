import { app, dialog, nativeImage, powerMonitor, type Session } from 'electron';
import { t } from '../../shared/i18n.js';
import type { ConfirmRequest } from '../../shared/types.js';
import { clearLocalPages } from '../pages/local-page-gate.js';
import type { StorageOrigins } from '../privacy/site-storage.js';
import { pinnedOnly, type SavedSession, type SavedWindow, type SessionStore } from '../tabs/persistence.js';
import type { ConfirmDialog } from '../window/confirm-dialog.js';
import type { MainWindow } from '../window/main-window.js';
import type { YalqenWindow } from '../window/window.js';
import { QuitController } from './quit.js';
import type { SettingsStore } from './settings.js';
import type { WindowRegistry } from './window-registry.js';

interface QuitSetupOptions {
  registry: Pick<WindowRegistry, 'windows' | 'current'>;
  mainWindow: Pick<MainWindow<YalqenWindow>, 'is' | 'waiting'>;
  settings: Pick<SettingsStore, 'get'>;
  store: Pick<SessionStore, 'saveNow'>;
  storageOrigins: Pick<StorageOrigins, 'clear'>;
  icon: string;
  unattended: boolean;
  confirmDialog(): Pick<ConfirmDialog, 'ask' | 'confirm'>;
  regularSessions(): Session[];
  updateSettings(patch: unknown): void;
}

function bringToFront(window: YalqenWindow): void {
  app.focus({ steal: true });
  if (window.window.isMinimized()) window.window.restore();
  window.focus();
}

// The questions asked before Yalqen quits, and the session saved when it does.
export function createQuit({
  registry: { windows, current },
  mainWindow,
  settings,
  store,
  storageOrigins,
  icon,
  unattended,
  confirmDialog,
  regularSessions,
  updateSettings,
}: QuitSetupOptions) {
  const savedWindow = (window: YalqenWindow): SavedWindow => ({
    ...window.tabs.toSavedWindow(),
    ...(window.webApp && { webAppId: window.webApp.id }),
    ...(mainWindow.is(window) && { main: true }),
  });
  const windowsToSave = () => {
    const closedMain = mainWindow.waiting();
    // A window that closes because its last tab did has nothing to come back to.
    const kept = windows.filter((window) => !window.isPrivate && window.tabs.activeTabId !== null);
    return [...kept.map(savedWindow), ...(closedMain ? [closedMain] : [])];
  };
  const sessionSnapshot = (): SavedSession => {
    const saved = windowsToSave();
    return {
      version: 2,
      windows:
        settings.get().startupBehavior === 'restore'
          ? saved
          : saved.map(pinnedOnly).filter((window) => window.tabs.length > 0),
    };
  };
  let systemShutdown = false;
  if (process.platform === 'darwin') {
    powerMonitor.on('shutdown', () => {
      systemShutdown = true;
    });
  }
  const askingWindow = () => current() ?? windows.at(-1);
  const confirmQuit = async (): Promise<boolean> => {
    const window = askingWindow();
    // Only macOS has a Quit command; elsewhere a quit request comes from a signal.
    if (process.platform !== 'darwin' || systemShutdown || unattended || !window || !settings.get().confirmQuit)
      return true;
    bringToFront(window);
    const answer = await confirmDialog().ask(
      window.window,
      {
        icon: 'close',
        image: nativeImage.createFromPath(icon).resize({ width: 128 }).toDataURL(),
        title: t('quit.title'),
        message: t('quit.message'),
        items: [],
        confirmLabel: t('quit.confirm'),
        cancelLabel: t('quit.cancel'),
        alwaysLabel: t('quit.always'),
        danger: true,
      },
      window.tabs.activeContents() ?? undefined,
    );
    if (answer === 'always') updateSettings({ confirmQuit: false });
    return answer !== false;
  };
  // Nobody can answer during a system shutdown or a bench run, so the quit goes ahead.
  const confirmWhileQuitting = (request: ConfirmRequest): Promise<boolean> => {
    if (systemShutdown || unattended) return Promise.resolve(true);
    const window = askingWindow();
    if (window) bringToFront(window);
    return confirmDialog().confirm(window?.window, request, window?.tabs.activeContents() ?? undefined);
  };
  const quit = new QuitController({
    windows,
    confirmQuit,
    confirmUnresponsive: (title) =>
      confirmWhileQuitting({
        icon: 'close',
        title: t('quit.unresponsiveTitle'),
        message: t('quit.unresponsiveMessage'),
        items: [title],
        confirmLabel: t('quit.anyway'),
        cancelLabel: t('quit.cancel'),
        danger: true,
      }),
    confirmRetry: () =>
      confirmWhileQuitting({
        icon: 'close',
        title: t('quit.changedTitle'),
        message: t('quit.changedMessage'),
        items: [],
        confirmLabel: t('quit.retry'),
        cancelLabel: t('quit.cancel'),
      }),
    beforeClose: async () => {
      if (!settings.get().clearOnExit) return;
      storageOrigins.clear();
      clearLocalPages();
      await Promise.allSettled(
        regularSessions().flatMap((browsing) => [browsing.clearStorageData(), browsing.clearCache()]),
      );
    },
    saveSession: (resume) =>
      store.saveNow(resume ? { version: 2, windows: windowsToSave(), resume: true } : sessionSnapshot()),
    quit: () => app.quit(),
  });
  return { quit, savedWindow, sessionSnapshot };
}

// Asks what to do with a window whose interface stopped answering; true means restart Yalqen.
export async function offerRestart({ window }: Pick<YalqenWindow, 'window'>): Promise<boolean> {
  if (window.isDestroyed()) return false;
  const { response } = await dialog.showMessageBox(window, {
    type: 'error',
    message: t('window.interfaceStuck'),
    detail: t('window.interfaceStuckDetail'),
    buttons: [t('settings.restart'), t('profiles.cancel')],
    defaultId: 0,
    cancelId: 1,
  });
  return response === 0;
}
