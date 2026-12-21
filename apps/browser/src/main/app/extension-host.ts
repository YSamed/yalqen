import type { Session } from 'electron';
import type { YalqenWindow, WindowOptions } from '../window/window.js';
import { preloadPath } from './paths.js';
import { ExtensionBridge } from '../extensions/extension-bridge.js';
import { WINDOW_ID_NONE } from '../../shared/extension-bridge.js';
import { ExtensionPopup } from '../extensions/extension-popup.js';
import { ExtensionPopupWindows } from '../extensions/extension-windows.js';

interface ExtensionHostOptions {
  daily: Session;
  windows: readonly YalqenWindow[];
  mainWindow(): YalqenWindow | null;
  openWindow(options: WindowOptions): YalqenWindow;
  focusedFirst(): readonly YalqenWindow[];
}

export function createExtensionHost({ daily, windows, mainWindow, openWindow, focusedFirst }: ExtensionHostOptions) {
  const extensionPopup = new ExtensionPopup();
  const tabsWindowOf = (contents: Electron.WebContents) => windows.find((window) => window.tabs.hasContents(contents));
  const extensionWindows = () => focusedFirst().filter((window) => !window.isPrivate && !window.window.isDestroyed());
  const extensionWindowById = (id: number | null) =>
    id === null ? mainWindow() : extensionWindows().find((window) => window.window.id === id);
  const extensionPopupWindows = new ExtensionPopupWindows(daily, {
    created: (state) => extensionBridge.windowCreated(state),
    removed: (id) => extensionBridge.windowRemoved(id),
  });
  const extensionBridge = new ExtensionBridge(
    daily,
    {
      open: (url, active) => {
        const window = mainWindow() ?? openWindow({});
        if (active) window.focus();
        return window.tabs.openContents(url, active);
      },
      close: (contents) => tabsWindowOf(contents)?.tabs.closeContents(contents) ?? false,
      isTab: (contents) => tabsWindowOf(contents) !== undefined,
      windowId: (contents) =>
        (tabsWindowOf(contents) ?? windows.find((window) => window.ownsExtensionSidePanel(contents)))?.window.id ??
        extensionPopup.windowId(contents) ??
        extensionPopupWindows.windowId(contents) ??
        WINDOW_ID_NONE,
      isActive: (contents) => tabsWindowOf(contents)?.tabs.isActiveContents(contents) ?? false,
      tabControl: (contents) => tabsWindowOf(contents)?.tabs.extensionControl(contents) ?? null,
      groupControl: (windowId) => extensionWindowById(windowId)?.tabs.extensionGroups() ?? null,
      viewType: (contents) =>
        tabsWindowOf(contents) || extensionPopupWindows.windowId(contents) !== undefined
          ? 'TAB'
          : windows.some((window) => window.ownsExtensionSidePanel(contents))
            ? 'SIDE_PANEL'
            : extensionPopup.windowId(contents) !== undefined
              ? 'POPUP'
              : null,
      windows: () => [
        ...extensionWindows().map((window) => ({ id: window.window.id, focused: window.window.isFocused() })),
        ...extensionPopupWindows.states(),
      ],
      openPopupWindow: (url, options) => extensionPopupWindows.create(url, options),
      focusWindow: (id) => {
        if (extensionPopupWindows.focus(id)) return true;
        const window = extensionWindowById(id);
        window?.focus();
        return window !== undefined;
      },
      removeWindow: (id) => extensionPopupWindows.remove(id),
      openAction: (extensionId, contents) =>
        ((contents && tabsWindowOf(contents)) ?? mainWindow())?.openExtensionAction(extensionId),
      openActionPopup: (windowId, popupUrl) => {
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
    },
    preloadPath('extension-apis'),
  );
  const watchExtensionWindow = (window: YalqenWindow) => {
    const { id } = window.window;
    extensionBridge.windowCreated({ id, focused: window.window.isFocused() });
    window.window.on('focus', () => extensionBridge.windowFocusChanged(id));
    window.window.on('blur', () =>
      setImmediate(() => {
        if (!extensionWindows().some((other) => other.window.isFocused()))
          extensionBridge.windowFocusChanged(WINDOW_ID_NONE);
      }),
    );
    window.window.once('closed', () => extensionBridge.windowRemoved(id));
  };
  return { extensionPopup, extensionBridge, watchExtensionWindow };
}
