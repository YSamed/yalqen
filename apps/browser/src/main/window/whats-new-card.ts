import {
  ipcMain,
  type BaseWindow,
  type IpcMainEvent,
  type Rectangle,
  type WebContents,
  type WebContentsView,
} from 'electron';
import { getLocale } from '../../shared/i18n.js';
import { WhatsNewChannel, type WhatsNewColors } from '../../shared/whats-new.js';
import { loadRenderer } from '../app/dev-renderer.js';
import { createOverlayView, raiseToTop } from './overlay-view.js';

const WIDTH = 344;
const HEIGHT = 384;
const INSET = 16;
// Room around the card for its shadow; WhatsNew.svelte pads the page by the same amount.
const SHADOW = 20;

export function whatsNewBounds(page: Rectangle): Rectangle {
  const width = Math.max(0, Math.min(WIDTH, page.width - INSET * 2)) + SHADOW * 2;
  const height = Math.max(0, Math.min(HEIGHT, page.height - INSET * 2)) + SHADOW * 2;
  return {
    x: page.x + page.width - INSET + SHADOW - width,
    y: page.y + page.height - INSET + SHADOW - height,
    width,
    height,
  };
}

interface WhatsNewCardOptions {
  preload: string;
  page: string;
  /** Where the page is, or null while it fills the screen. */
  pageArea: (window: BaseWindow) => Rectangle | null;
  colors: (window: BaseWindow) => WhatsNewColors;
  onClosed: (kind: WhatsNewKind) => void;
  onInstall: () => void;
}

/** `update` is a downloaded version waiting for a restart; `news` lists what the running version brought. */
export type WhatsNewKind = 'news' | 'update';

interface OpenCard {
  kind: WhatsNewKind;
  window: BaseWindow;
  view: WebContentsView;
  loaded: Promise<boolean>;
  colors: WhatsNewColors;
  returnFocus: WebContents | null;
}

export class WhatsNewCard {
  private current: OpenCard | null = null;

  constructor(private readonly options: WhatsNewCardOptions) {
    ipcMain.on(WhatsNewChannel.close, this.onClose);
    ipcMain.on(WhatsNewChannel.install, this.onInstall);
  }

  /** Opens without taking focus; resolves to whether the card is on screen. */
  open(window: BaseWindow, kind: WhatsNewKind, version: string): Promise<boolean> {
    if (this.current?.window === window && this.current.kind === kind) return this.current.loaded;
    this.close();
    if (window.isDestroyed()) return Promise.resolve(false);
    const view = createOverlayView(this.options.preload);
    const colors = this.options.colors(window);
    const { accent, tint } = colors;
    const query = { lang: getLocale(), kind, version, accent, ...(tint && { tint }) };
    const loaded = loadRenderer(view.webContents, this.options.page, query).then(
      () => this.current?.view === view,
      (error: unknown) => {
        console.warn('[whats-new] could not open the card:', error);
        if (this.current?.view === view) this.close();
        return false;
      },
    );
    this.current = { kind, window, view, loaded, colors, returnFocus: null };
    window.contentView.addChildView(view);
    window.once('closed', this.close);
    this.relayout(window);
    return loaded;
  }

  async openFocused(window: BaseWindow, version: string, returnFocus: WebContents | null): Promise<void> {
    if (!(await this.open(window, 'news', version)) || !this.current) return;
    this.current.returnFocus = returnFocus;
    this.current.view.webContents.focus();
  }

  get isOpen(): boolean {
    return this.current !== null;
  }

  relayout(window: BaseWindow): void {
    if (this.current?.window !== window) return;
    const area = this.options.pageArea(window);
    this.current.view.setVisible(area !== null);
    if (area) this.current.view.setBounds(whatsNewBounds(area));
  }

  keepOnTop(window: BaseWindow): void {
    if (this.current?.window !== window) return;
    raiseToTop(window, this.current.view);
    const colors = this.options.colors(window);
    if (colors.accent === this.current.colors.accent && colors.tint === this.current.colors.tint) return;
    this.current.colors = colors;
    this.current.view.webContents.send(WhatsNewChannel.colors, colors);
  }

  destroy(): void {
    ipcMain.off(WhatsNewChannel.close, this.onClose);
    ipcMain.off(WhatsNewChannel.install, this.onInstall);
    this.close();
  }

  private readonly close = (): void => {
    const current = this.current;
    if (!current) return;
    this.current = null;
    const { window, view, returnFocus } = current;
    const focused = !view.webContents.isDestroyed() && view.webContents.isFocused();
    if (!window.isDestroyed()) {
      window.off('closed', this.close);
      window.contentView.removeChildView(view);
    }
    if (!view.webContents.isDestroyed()) view.webContents.close();
    if (focused && returnFocus && !returnFocus.isDestroyed()) returnFocus.focus();
  };

  private readonly onClose = (event: IpcMainEvent): void => {
    if (!this.current || event.sender !== this.current.view.webContents) return;
    const { kind } = this.current;
    this.close();
    this.options.onClosed(kind);
  };

  private readonly onInstall = (event: IpcMainEvent): void => {
    if (this.current?.kind !== 'update' || event.sender !== this.current.view.webContents) return;
    this.close();
    this.options.onInstall();
  };
}
