import {
  ipcMain,
  type BaseWindow,
  type IpcMainEvent,
  type Rectangle,
  type WebContents,
  type WebContentsView,
} from 'electron';
import { AutofillPickerChannel, PageChannel, type PickerKey, type PickerRequest } from '../../shared/types.js';
import { getLocale } from '../../shared/i18n.js';
import { loadRenderer } from '../app/dev-renderer.js';
import { closeWhenIdle, createOverlayView, raiseToTop } from './overlay-view.js';

// Room around the card for its shadow; the page draws the card this far inside the view.
const SHADOW_MARGIN = 16;
const GAP = 4;
const EDGE = 8;
const KEYS = new Set<PickerKey>(['ArrowUp', 'ArrowDown', 'Enter', 'Escape']);

interface AutofillPickerOptions {
  preload: string;
  page: string;
  accent: () => string;
  tint?: (window: BaseWindow) => string | null;
}

export interface PickerOpenRequest extends PickerRequest {
  window: BaseWindow;
  contents: WebContents;
  // In window content coordinates.
  anchor: Rectangle;
  manage?: () => void;
}

interface OpenPicker {
  token: number;
  request: PickerOpenRequest;
  resolve: (id: string | null) => void;
  detach: () => void;
}

export function placeCard(
  anchor: Rectangle,
  card: { width: number; height: number },
  area: { width: number; height: number },
): { x: number; y: number } {
  const preferred = anchor.width >= card.width ? anchor.x : anchor.x + anchor.width - card.width;
  const x = Math.max(EDGE, Math.min(preferred, area.width - card.width - EDGE));
  const below = anchor.y + anchor.height + GAP;
  const above = anchor.y - GAP - card.height;
  const fitsBelow = below + card.height + EDGE <= area.height;
  const y = fitsBelow || above < EDGE ? Math.max(EDGE, Math.min(below, area.height - card.height - EDGE)) : above;
  return { x, y };
}

export class AutofillPicker {
  private view: WebContentsView | null = null;
  private loaded: Promise<void> | null = null;
  private host: BaseWindow | null = null;
  private current: OpenPicker | null = null;
  private token = 0;
  private idle: NodeJS.Timeout | null = null;

  constructor(private readonly options: AutofillPickerOptions) {
    ipcMain.on(AutofillPickerChannel.size, this.onSize);
    ipcMain.on(AutofillPickerChannel.answer, this.onAnswer);
    ipcMain.on(AutofillPickerChannel.manage, this.onManage);
    ipcMain.on(PageChannel.pickerKey, this.onPageKey);
    ipcMain.on(PageChannel.pickerFilter, this.onPageFilter);
  }

  async choose(request: PickerOpenRequest): Promise<string | null> {
    const { window, contents } = request;
    if (window.isDestroyed() || contents.isDestroyed()) return null;
    this.cancel();
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const view = this.ensureView(window);
    const token = ++this.token;
    const result = new Promise<string | null>((resolve) => {
      this.current = { token, request, resolve, detach: this.watch(request) };
    });
    try {
      await this.loaded;
    } catch {
      this.dispose();
      return null;
    }
    if (this.current?.token === token && !view.webContents.isDestroyed()) {
      const { title, items, emptyLabel, manageLabel, filter, focus } = request;
      view.webContents.send(AutofillPickerChannel.open, {
        token,
        title,
        items,
        emptyLabel,
        manageLabel: request.manage ? manageLabel : undefined,
        filter,
        focus,
        accent: this.options.accent(),
        tint: this.options.tint?.(window) ?? null,
      });
    }
    return result;
  }

  keepOnTop(window: BaseWindow): void {
    if (this.current && this.host === window && this.view) raiseToTop(window, this.view);
  }

  destroy(): void {
    ipcMain.off(AutofillPickerChannel.size, this.onSize);
    ipcMain.off(AutofillPickerChannel.answer, this.onAnswer);
    ipcMain.off(AutofillPickerChannel.manage, this.onManage);
    ipcMain.off(PageChannel.pickerKey, this.onPageKey);
    ipcMain.off(PageChannel.pickerFilter, this.onPageFilter);
    this.dispose();
  }

  private ensureView(window: BaseWindow): WebContentsView {
    if (!this.view || this.view.webContents.isDestroyed()) {
      this.view = createOverlayView(this.options.preload);
      this.view.setVisible(false);
      this.view.webContents.on('blur', this.cancel);
      this.loaded = loadRenderer(this.view.webContents, this.options.page, { lang: getLocale() });
    }
    if (this.host !== window) {
      if (this.host && !this.host.isDestroyed()) {
        this.host.contentView.removeChildView(this.view);
        this.host.off('closed', this.dispose);
      }
      this.host = window;
      window.once('closed', this.dispose);
    }
    // A card the page has not measured yet stays hidden, so this size never shows.
    this.view.setBounds({ x: 0, y: 0, width: 400, height: 480 });
    raiseToTop(window, this.view);
    return this.view;
  }

  private watch({ window, contents }: PickerOpenRequest): () => void {
    const navigation = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
      if (event.isMainFrame) this.cancel();
    };
    // Focus moves to the card when it is clicked; anywhere else means the user left the field.
    const blur = () =>
      setImmediate(() => {
        if (!this.view?.webContents.isDestroyed() && !this.view?.webContents.isFocused()) this.cancel();
      });
    contents.on('did-start-navigation', navigation);
    contents.on('blur', blur);
    contents.once('destroyed', this.cancel);
    window.on('resize', this.cancel);
    return () => {
      if (!contents.isDestroyed()) {
        contents.off('did-start-navigation', navigation);
        contents.off('blur', blur);
        contents.off('destroyed', this.cancel);
      }
      if (!window.isDestroyed()) window.off('resize', this.cancel);
    };
  }

  private finish(id: string | null): void {
    const current = this.current;
    if (!current) return;
    this.current = null;
    current.detach();
    this.view?.setVisible(false);
    const { contents } = current.request;
    if (!contents.isDestroyed() && this.view?.webContents.isFocused()) contents.focus();
    this.idle = closeWhenIdle(this.idle, this.dispose);
    current.resolve(id);
  }

  private readonly cancel = (): void => this.finish(null);

  private readonly dispose = (): void => {
    this.cancel();
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const view = this.view;
    this.view = null;
    this.loaded = null;
    if (this.host && !this.host.isDestroyed() && view) {
      this.host.contentView.removeChildView(view);
      this.host.off('closed', this.dispose);
    }
    this.host = null;
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
  };

  private fromCard(event: IpcMainEvent, token: unknown): OpenPicker | null {
    const current = this.current;
    return current && current.token === token && event.sender === this.view?.webContents ? current : null;
  }

  private readonly onSize = (event: IpcMainEvent, token: unknown, width: unknown, height: unknown): void => {
    const current = this.fromCard(event, token);
    const view = this.view;
    if (!current || !view || typeof width !== 'number' || typeof height !== 'number') return;
    if (!(width > 0 && height > 0)) {
      view.setVisible(false);
      return;
    }
    const { window, anchor } = current.request;
    const area = window.getContentBounds();
    const { x, y } = placeCard(anchor, { width, height }, area);
    view.setBounds({
      x: Math.round(x - SHADOW_MARGIN),
      y: Math.round(y - SHADOW_MARGIN),
      width: Math.ceil(width + SHADOW_MARGIN * 2),
      height: Math.ceil(height + SHADOW_MARGIN * 2),
    });
    view.setVisible(true);
    if (current.request.focus && !view.webContents.isFocused()) view.webContents.focus();
  };

  private readonly onAnswer = (event: IpcMainEvent, token: unknown, id: unknown): void => {
    const current = this.fromCard(event, token);
    if (!current) return;
    this.finish(current.request.items.some((item) => item.id === id) ? (id as string) : null);
  };

  private readonly onManage = (event: IpcMainEvent, token: unknown): void => {
    const current = this.fromCard(event, token);
    if (!current?.request.manage) return;
    const manage = current.request.manage;
    this.cancel();
    manage();
  };

  private fromPage(event: IpcMainEvent): OpenPicker | null {
    const current = this.current;
    return current && event.sender === current.request.contents && event.senderFrame === event.sender.mainFrame
      ? current
      : null;
  }

  private readonly onPageKey = (event: IpcMainEvent, key: unknown): void => {
    const current = this.fromPage(event);
    if (!current || !KEYS.has(key as PickerKey)) return;
    if (key === 'Escape') this.cancel();
    else this.view?.webContents.send(AutofillPickerChannel.key, key);
  };

  private readonly onPageFilter = (event: IpcMainEvent, text: unknown): void => {
    const current = this.fromPage(event);
    if (!current || current.request.filter === undefined || typeof text !== 'string') return;
    this.view?.webContents.send(AutofillPickerChannel.filter, text.slice(0, 200));
  };
}
