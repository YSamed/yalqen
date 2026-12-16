import { ipcMain, type BaseWindow, type IpcMainEvent, type WebContents, type WebContentsView } from 'electron';
import {
  CommandBarChannel,
  type AddressSuggestion,
  type CommandBarAction,
  type CommandBarArea,
  type CommandBarOpen,
  type DevCommandId,
  type SearchEngineId,
  type TabId,
} from '../../shared/types.js';
import { isZoomCommand, sidebarMenuAction, type SidebarMenuAction } from '../../shared/sidebar-menu.js';
import { SEARCH_ENGINES } from './search.js';
import { isDevCommandId } from '../devtools/dev-commands.js';
import { getLocale } from '../../shared/i18n.js';
import { loadRenderer } from '../app/dev-renderer.js';
import { createOverlayView, raiseToTop } from '../window/overlay-view.js';

const NEXT_FRAME_SCRIPT = 'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))';

interface CommandBarOptions {
  preload: string;
  page: string;
}

export interface CommandBarHost {
  window: BaseWindow;
  onSubmit: (input: string, mode: CommandBarOpen['mode'], engine?: SearchEngineId) => void;
  onDismiss: () => void;
  onInput: (input: string) => void;
  onSwitchTab: (id: TabId) => void;
  onRunCommand: (id: DevCommandId) => void;
  onSidebarMenu: (action: SidebarMenuAction) => void;
  onDragDownload: (id: string, contents: WebContents) => void;
}

export class CommandBar {
  private view: WebContentsView | null = null;
  private host: CommandBarHost | null = null;
  private opened = false;
  private mode: CommandBarOpen['mode'] = 'navigate';
  private ready = false;
  private loaded: Promise<void> = Promise.resolve();
  private lastOpen: CommandBarOpen | null = null;
  private destroyed = false;
  private parked: BaseWindow | null = null;

  constructor(private readonly options: CommandBarOptions) {
    ipcMain.on(CommandBarChannel.action, this.onAction);
  }

  open(host: CommandBarHost, open: CommandBarOpen): void {
    const view = this.ensureView();
    if (this.host && this.host.window !== host.window) this.close();
    this.host = host;
    this.fitWindow(host.window);
    this.mode = open.mode;
    this.lastOpen = open;
    if (!this.opened) {
      this.opened = true;
      this.unpark();
      host.window.contentView.addChildView(view);
    } else {
      this.keepOnTop(host.window);
    }
    host.window.focus();
    view.webContents.focus();
    if (this.ready) view.webContents.send(CommandBarChannel.open, open);
  }

  // The bar follows the page area, so it moves with the sidebar like the new tab search does.
  updateArea(window: BaseWindow, area: CommandBarArea): void {
    if (!this.isOpenIn(window) || !this.lastOpen?.area) return;
    this.lastOpen = { ...this.lastOpen, area };
    this.view?.webContents.send(CommandBarChannel.area, area);
  }

  showSuggestions(window: BaseWindow, input: string, suggestions: AddressSuggestion[]): void {
    if (this.isOpenIn(window)) this.view?.webContents.send(CommandBarChannel.suggestions, { input, suggestions });
  }

  // Sent apart from open so the menu keeps its focus, flyout and search text.
  updateZoom(window: BaseWindow, zoom: number): void {
    const open = this.lastOpen;
    if (!this.isOpenIn(window) || !open?.menu) return;
    this.lastOpen = { ...open, menu: { ...open.menu, zoom } };
    this.view?.webContents.send(CommandBarChannel.zoom, zoom);
  }

  close(window?: BaseWindow): void {
    if (!this.opened || !this.view || !this.host) return;
    if (window && this.host.window !== window) return;
    this.opened = false;
    this.lastOpen = null;
    if (!this.host.window.isDestroyed()) this.host.window.contentView.removeChildView(this.view);
  }

  // A hidden view takes no drops, so the page under it can receive the file while the view stays the drag source.
  private parkForDrag(): void {
    if (!this.opened || !this.view || !this.host) return;
    this.opened = false;
    this.lastOpen = null;
    this.parked = this.host.window;
    this.view.setVisible(false);
  }

  private unpark(): void {
    const window = this.parked;
    this.parked = null;
    if (!this.view) return;
    if (window && !window.isDestroyed()) window.contentView.removeChildView(this.view);
    this.view.setVisible(true);
  }

  release(window: BaseWindow): void {
    if (this.parked === window) this.unpark();
    if (this.host?.window !== window) return;
    this.close();
    this.host = null;
  }

  fitWindow(window: BaseWindow): void {
    if (!this.view || this.host?.window !== window) return;
    const { width, height } = window.getContentBounds();
    this.view.setBounds({ x: 0, y: 0, width, height });
  }

  prewarm(): void {
    if (!this.destroyed) this.ensureView();
  }

  async painted(): Promise<void> {
    const contents = this.view?.webContents;
    if (!contents || contents.isDestroyed()) return;
    await this.loaded;
    await contents.executeJavaScript(NEXT_FRAME_SCRIPT);
  }

  keepOnTop(window: BaseWindow): void {
    if (!this.view || !this.isOpenIn(window)) return;
    raiseToTop(window, this.view);
  }

  destroy(): void {
    this.destroyed = true;
    ipcMain.off(CommandBarChannel.action, this.onAction);
    this.close();
    this.unpark();
    this.host = null;
    if (this.view && !this.view.webContents.isDestroyed()) this.view.webContents.close();
    this.view = null;
  }

  isOpenIn(window: BaseWindow): boolean {
    return this.opened && this.host?.window === window;
  }

  // The next open builds a fresh bar; a dead one would cover the page and take its clicks.
  private dropCrashed(view: WebContentsView): void {
    if (this.view !== view) return;
    this.close();
    this.unpark();
    this.view = null;
    this.ready = false;
    setImmediate(() => {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    });
  }

  private ensureView(): WebContentsView {
    if (this.view) return this.view;
    const view = createOverlayView(this.options.preload);
    const contents = view.webContents;
    this.view = view;
    contents.once('render-process-gone', () => this.dropCrashed(view));
    this.loaded = loadRenderer(contents, this.options.page, { lang: getLocale() }).then(() => {
      if (this.view !== view) return;
      this.ready = true;
      if (this.opened && this.lastOpen) contents.send(CommandBarChannel.open, this.lastOpen);
    });
    return view;
  }

  private readonly onAction = (event: IpcMainEvent, action: CommandBarAction): void => {
    const host = this.host;
    if (!this.view || event.sender !== this.view.webContents || !this.opened || !host) return;
    if (action.type === 'input') {
      if (typeof action.input === 'string') host.onInput(action.input);
      return;
    }
    const menu = this.mode === 'sidebar-menu' ? this.lastOpen?.menu : undefined;
    const dragged = action.type === 'drag-download' ? sidebarMenuAction(action, menu) : null;
    if (dragged?.type === 'drag-download') {
      this.parkForDrag();
      return host.onDragDownload(dragged.id, event.sender);
    }
    const menuAction = sidebarMenuAction(action, menu);
    // Zoom steps keep the menu open so the shown level can be changed again.
    if (menuAction?.type === 'sidebar-command' && isZoomCommand(menuAction.command))
      return host.onSidebarMenu(menuAction);
    this.close();
    if (menu) {
      if (menuAction) host.onSidebarMenu(menuAction);
      else host.onDismiss();
    } else if (action.type === 'switch-tab' && typeof action.id === 'string') {
      host.onSwitchTab(action.id);
    } else if (action.type === 'run-command' && isDevCommandId(action.id)) {
      host.onRunCommand(action.id);
    } else if (action.type === 'submit' && typeof action.input === 'string' && action.input.trim() !== '') {
      host.onSubmit(action.input, this.mode, SEARCH_ENGINES.find(({ id }) => id === action.engine)?.id);
    } else {
      host.onDismiss();
    }
  };
}
