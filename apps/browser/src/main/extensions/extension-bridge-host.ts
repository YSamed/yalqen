import type { ServiceWorkerMain, WebContents } from 'electron';
import type { ExtensionWindowState } from '../../shared/extension-bridge.js';
import type { PopupWindowOptions } from './extension-windows.js';

export interface ExtensionTabControl {
  index: number;
  pinned: boolean;
  muted: boolean;
  activate(): void;
  move(index: number): void;
  duplicate(): WebContents | null;
  discard(): boolean;
  setPinned(pinned: boolean): void;
  setMuted(muted: boolean): void;
  group: string | null;
  setGroup(name: string | null): boolean;
}

interface ExtensionGroupControl {
  list(): { name: string; collapsed: boolean }[];
  newName(base: string): string;
  rename(name: string, next: string): boolean;
  setCollapsed(name: string, collapsed: boolean): void;
}

/** The parts of Yalqen's windows and tabs that extensions reach. */
export interface ExtensionBridgeHost {
  open(url: string | null, active: boolean): WebContents | null;
  close(contents: WebContents): boolean;
  isTab(contents: WebContents): boolean;
  viewType(contents: WebContents): 'TAB' | 'POPUP' | 'SIDE_PANEL' | null;
  openPopupWindow(url: string, options: PopupWindowOptions): ExtensionWindowState;
  focusWindow(id: number): boolean;
  removeWindow(id: number): boolean;
  windowId(contents: WebContents): number;
  isActive(contents: WebContents): boolean;
  tabControl?(contents: WebContents): ExtensionTabControl | null;
  groupControl?(windowId: number): ExtensionGroupControl | null;
  windows(): ExtensionWindowState[];
  openAction(extensionId: string, contents: WebContents | null): void;
  openActionPopup(
    windowId: number | null,
    popupUrl: (activeTab: WebContents | null) => string | null,
  ): 'opened' | 'no-window' | 'no-popup';
  openSidePanel(extensionId: string, url: string, windowId: number | null): WebContents | null;
  closeSidePanel(extensionId: string, windowId: number | null): void;
  sidePanelOpen(extensionId: string, windowId: number): boolean;
  refreshSidePanel(windowId: number): void;
  opensPanelOnAction(extensionId: string): boolean;
  setOpensPanelOnAction(extensionId: string, opens: boolean): void;
}

/** Who calls an API: a page of the extension or its worker. */
export interface ExtensionCaller {
  contents?: WebContents;
  worker?: ServiceWorkerMain;
}
