import { BaseWindow, type Session } from 'electron';
import type { ExtensionMiniWindow } from '../window/mini-window-extensions.js';
import type { YalqenWindow, WindowOptions } from '../window/window.js';
import { preloadPath } from './paths.js';
import { ExtensionBridge } from '../extensions/extension-bridge.js';
import { WINDOW_ID_NONE } from '../../shared/extension-bridge.js';
import { ExtensionPopup } from '../extensions/extension-popup.js';
import { ExtensionPopupWindows } from '../extensions/extension-windows.js';
import type { ExtensionManager } from '../extensions/extensions.js';

interface ExtensionHostOptions {
  daily: Session;
  extensions: Pick<ExtensionManager, 'opensPanelOnAction' | 'setOpensPanelOnAction'>;
  windows: readonly YalqenWindow[];
  mainWindow(): YalqenWindow | null;
  openWindow(options: WindowOptions): YalqenWindow;
  focusedFirst(): readonly YalqenWindow[];
}

export function createExtensionHost({
  daily,
  extensions,
  windows,
  mainWindow,
  openWindow,
  focusedFirst,
}: ExtensionHostOptions) {
  const extensionPopup = new ExtensionPopup();
  const tabsWindowOf = (contents: Electron.WebContents) => windows.find((window) => window.tabs.hasContents(contents));
  const extensionWindows = () => focusedFirst().filter((window) => !window.isPrivate && !window.window.isDestroyed());
  const extensionWindowById = (id: number | null) =>
    id === null ? mainWindow() : extensionWindows().find((window) => window.window.id === id);
  const miniWindows = new Set<ExtensionMiniWindow>();
  const miniById = (id: number | null) => [...miniWindows].find((mini) => mini.window.id === id);
  // A page moved into a tab belongs to that tab's window, also while its mini window is still closing.
  const miniOf = (contents: Electron.WebContents) =>
    tabsWindowOf(contents) ? undefined : [...miniWindows].find((mini) => mini.contents === contents);
  const extensionPopupWindows = new ExtensionPopupWindows(daily, {
    created: (state) => extensionBridge.windowCreated(state),
    removed: (id) => extensionBridge.windowRemoved(id),
  });
  const windowId = (contents: Electron.WebContents) =>
    (tabsWindowOf(contents) ?? windows.find((window) => window.ownsExtensionSidePanel(contents)))?.window.id ??
    miniOf(contents)?.window.id ??
    extensionPopup.windowId(contents) ??
    extensionPopupWindows.windowId(contents) ??
    WINDOW_ID_NONE;
  const extensionBridge = new ExtensionBridge(
    daily,
    {
      open: (url, active) => {
        const window = mainWindow() ?? openWindow({});
        if (active) window.focus();
        return window.tabs.openContents(url, active);
      },
      close: (contents) => {
        const mini = miniOf(contents);
        mini?.window.close();
        return mini !== undefined || (tabsWindowOf(contents)?.tabs.closeContents(contents) ?? false);
      },
      isTab: (contents) => tabsWindowOf(contents) !== undefined || miniOf(contents) !== undefined,
      windowId,
      isActive: (contents) => tabsWindowOf(contents)?.tabs.isActiveContents(contents) ?? miniOf(contents) !== undefined,
      tabControl: (contents) => tabsWindowOf(contents)?.tabs.extensionControl(contents) ?? null,
      groupControl: (windowId) => extensionWindowById(windowId)?.tabs.extensionGroups() ?? null,
      viewType: (contents) =>
        tabsWindowOf(contents) || miniOf(contents) || extensionPopupWindows.windowId(contents) !== undefined
          ? 'TAB'
          : windows.some((window) => window.ownsExtensionSidePanel(contents))
            ? 'SIDE_PANEL'
            : extensionPopup.windowId(contents) !== undefined
              ? 'POPUP'
              : null,
      windows: () => [
        ...extensionWindows().map((window) => ({ id: window.window.id, focused: window.window.isFocused() })),
        ...[...miniWindows].map(({ window }) => ({
          id: window.id,
          focused: window.isFocused(),
          type: 'popup' as const,
        })),
        ...extensionPopupWindows.states(),
      ],
      openPopupWindow: (url, options) => extensionPopupWindows.create(url, options),
      focusWindow: (id) => {
        if (extensionPopupWindows.focus(id)) return true;
        const window = miniById(id)?.window ?? extensionWindowById(id);
        window?.focus();
        return window !== undefined;
      },
      removeWindow: (id) => {
        const mini = miniById(id);
        mini?.window.close();
        return mini !== undefined || extensionPopupWindows.remove(id);
      },
      openAction: (extensionId, contents) => {
        const mini = contents && miniOf(contents);
        if (mini) mini.openAction(extensionId);
        else ((contents && tabsWindowOf(contents)) ?? mainWindow())?.openExtensionAction(extensionId);
      },
      openActionPopup: (windowId, popupUrl) => {
        const mini = miniById(windowId);
        if (mini) {
          const url = popupUrl(mini.contents);
          if (url) mini.openActionPopup(url);
          return url ? 'opened' : 'no-popup';
        }
        const window = extensionWindowById(windowId);
        if (!window) return 'no-window';
        const url = popupUrl(window.tabs.activeContents());
        if (!url) return 'no-popup';
        window.openExtensionActionPopup(url);
        return 'opened';
      },
      openSidePanel: (extensionId, url, windowId) =>
        extensionWindowById(windowId)?.openExtensionSidePanel(extensionId, url) ?? null,
      closeSidePanel: (extensionId, windowId) => {
        for (const window of windowId === null ? windows : [extensionWindowById(windowId)])
          window?.closeExtensionSidePanel(extensionId);
      },
      sidePanelOpen: (extensionId, windowId) => extensionWindowById(windowId)?.sidePanelExtension === extensionId,
      refreshSidePanel: (windowId) => extensionWindowById(windowId)?.syncExtensionSidePanel(),
      opensPanelOnAction: (extensionId) => extensions.opensPanelOnAction(extensionId),
      setOpensPanelOnAction: (extensionId, opens) => extensions.setOpensPanelOnAction(extensionId, opens),
    },
    preloadPath('extension-apis'),
  );
  const watchWindow = (window: BaseWindow, type?: 'popup') => {
    const { id } = window;
    extensionBridge.windowCreated({ id, focused: window.isFocused(), type });
    window.on('focus', () => extensionBridge.windowFocusChanged(id));
    window.on('blur', () =>
      setImmediate(() => {
        if (![...extensionWindows(), ...miniWindows].some((other) => other.window.isFocused()))
          extensionBridge.windowFocusChanged(WINDOW_ID_NONE);
      }),
    );
    window.once('closed', () => extensionBridge.windowRemoved(id));
  };
  const watchExtensionWindow = (window: YalqenWindow) => watchWindow(window.window);
  const watchMiniWindow = (mini: ExtensionMiniWindow) => {
    const { window, contents } = mini;
    miniWindows.add(mini);
    // Not on `closed`: Windows crashes when the popup loses focus and goes away while its window is closing.
    window.once('close', () => extensionPopup.close(window));
    window.once('closed', () => miniWindows.delete(mini));
    watchWindow(window, 'popup');
    contents.once('did-start-navigation', () => {
      if (!window.isDestroyed()) extensionBridge.tabsChanged(window.id, contents);
    });
  };
  const windowOfPage = (contents: Electron.WebContents) => BaseWindow.fromId(windowId(contents));
  return { extensionPopup, extensionBridge, watchExtensionWindow, watchMiniWindow, windowOfPage };
}
