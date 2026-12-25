import { BaseWindow, Menu, dialog } from 'electron';
import { toggleReader } from '../pages/reader.js';
import { t } from '../../shared/i18n.js';
import { NEW_TAB_URL, type DeviceId } from '../../shared/types.js';
import { DEVICES } from '../devtools/devices.js';
import type { WindowOptions, YalqenWindow } from '../window/window.js';
import { showCrashLog } from './crash-log.js';
import { buildMenu } from './menu.js';
import { toggledPanel, type SettingsStore } from './settings.js';
import type { Updater } from './updater.js';

export interface AppMenuHost {
  current(): YalqenWindow | null;
  openWindow(options: WindowOptions): YalqenWindow;
  settings: SettingsStore;
  updateSettings(patch: unknown): void;
  updater: Updater;
  toggleBookmark(url: string, title: string, space: string): void;
  saveReadingPage(window: YalqenWindow): void;
  showWhatsNew(window: YalqenWindow): void;
  hideElement(window: YalqenWindow): void;
  clipToEasel(window: YalqenWindow): void;
  installWebApp(window: YalqenWindow): void;
  manageWebApps(window: YalqenWindow): void;
  deviceId(): DeviceId;
  selectDevice(id: DeviceId): void;
}

export function installAppMenu(host: AppMenuHost): void {
  const { settings, updateSettings, updater } = host;
  const current = () => host.current();
  const from = () => current() ?? undefined;
  const inWindow = (run: (window: YalqenWindow) => void) => () => {
    const window = current();
    run(
      window && !window.window.isDestroyed() && !window.webApp
        ? window
        : host.openWindow({ from: window ?? undefined }),
    );
  };
  const selectTab = (window: YalqenWindow, offset: number) =>
    settings.get().recentTabCycling ? window.tabs.selectRecent(offset) : window.tabs.selectRelative(offset);
  Menu.setApplicationMenu(
    buildMenu(
      {
        newTab: inWindow((window) => window.tabs.openInActiveMode()),
        newWindow: () => host.openWindow({ from: from() }),
        newPrivateWindow: () => host.openWindow({ isPrivate: true, from: from() }),
        newDeveloperWindow: () => host.openWindow({ developer: true, from: from() }),
        newPrivateTab: inWindow((window) => window.tabs.open(NEW_TAB_URL, { isPrivate: true })),
        closeTab: () => {
          const window = current();
          if (window?.dismissPeek()) return;
          if (window && window.tabs.count === 1) {
            window.close();
            return;
          }
          const tabs = window?.tabs;
          if (tabs && tabs.selectedTabIds.length > 1) void tabs.closeSelected();
          else if (tabs?.activeTabId) tabs.close(tabs.activeTabId);
        },
        closeWindow: () => BaseWindow.getFocusedWindow()?.close(),
        reopenClosedTab: inWindow((window) => window.tabs.reopenClosed()),
        showArchive: inWindow((window) => window.tabs.openArchive()),
        cleanTabs: () => void current()?.tabs.cleanTabs(),
        moveTabToNewWindow: inWindow((window) => window.moveActiveTabToNewWindow()),
        selectNextTab: inWindow((window) => selectTab(window, 1)),
        selectPreviousTab: inWindow((window) => selectTab(window, -1)),
        selectTab: (index) => current()?.tabs.selectByIndex(index),
        switchSpace: (index) => current()?.tabs.switchSpaceByIndex(index),
        focusAddress: inWindow((window) => window.openAddress()),
        find: () => current()?.openFind(),
        findNext: (forward) => current()?.openFind(forward),
        home: inWindow((window) => window.goHome()),
        reload: () => {
          const window = current();
          if (!window?.reloadPeek()) window?.tabs.reload();
        },
        hardReload: () => current()?.tabs.reloadIgnoringCache(),
        toggleReader: () => {
          const window = current(),
            contents = window?.tabs.activeContents();
          if (!window || !contents) return;
          const url = contents.getURL();
          void toggleReader(contents, () => window.tabs.activeContents() === contents).then((opened) => {
            if (
              opened === false &&
              !contents.isDestroyed() &&
              !window.window.isDestroyed() &&
              window.tabs.activeContents() === contents &&
              contents.getURL() === url
            )
              void dialog.showMessageBox(window.window, { type: 'info', message: t('reader.unavailable') });
          });
        },
        darkSites: settings.get().darkSites,
        toggleDarkSites: () => updateSettings({ darkSites: !settings.get().darkSites }),
        zoom: (direction) => current()?.tabs.zoom(direction),
        togglePanel: () => updateSettings(toggledPanel(settings.get())),
        showCrashLog,
        toggleFullScreen: () => current()?.toggleFullScreen(),
        toggleAgentPanel: () => current()?.toggleAgentPanel(),
        toggleDevTools: () => current()?.tabs.toggleDevTools(),
        toggleDeviceView: () => current()?.tabs.toggleEmulation(host.deviceId()),
        rotateDevice: () => current()?.tabs.rotateDevice(),
        devices: DEVICES.map((device) => ({
          id: device.id,
          label: device.label,
          checked: device.id === host.deviceId(),
        })),
        selectDevice: (id) => {
          host.selectDevice(id);
          current()?.tabs.selectDevice(id);
        },
        openSettings: inWindow((window) => window.tabs.openSettings()),
        checkForUpdates:
          updater.status().state === 'unavailable' || updater.status().state === 'managed'
            ? null
            : inWindow((window) => {
                updater.check();
                window.tabs.openSettings();
              }),
        showWhatsNew: inWindow((window) => host.showWhatsNew(window)),
        reportProblem: () => (current() ?? host.openWindow({})).reportProblem(),
        toggleBookmark: () => {
          const tabs = current()?.tabs;
          const page = tabs?.activePage();
          if (tabs && page) host.toggleBookmark(page.url, page.title, tabs.activeSpaceId);
        },
        showBookmarks: inWindow((window) => window.tabs.openBookmarks()),
        saveReadingPage: inWindow((window) => host.saveReadingPage(window)),
        showReadingList: inWindow((window) => window.tabs.openReadingList()),
        showWorkspaces: inWindow((window) => window.tabs.openWorkspaces()),
        showBoosts: inWindow((window) => window.tabs.openBoosts()),
        hideElement: inWindow((window) => host.hideElement(window)),
        showEasels: inWindow((window) => window.tabs.openEasels()),
        clipToEasel: inWindow((window) => host.clipToEasel(window)),
        installWebApp: () => {
          const window = current();
          if (window) host.installWebApp(window);
        },
        manageWebApps: () => host.manageWebApps(current() ?? host.openWindow({})),
        print: () => current()?.print(),
        savePdf: () => void current()?.savePageAsPdf(),
        savePage: () => void current()?.savePageOffline(),
        openFile: inWindow((window) => {
          if (!window.promotePeek()) void window.openLocalFiles();
        }),
        viewSource: () => current()?.tabs.viewSource(),
        devCommand: (id) => current()?.runDevCommand(id),
      },
      settings.get().shortcuts,
    ),
  );
}
