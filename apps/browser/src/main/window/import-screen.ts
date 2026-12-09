import {
  ipcMain,
  type BaseWindow,
  type Rectangle,
  type IpcMainEvent,
  type WebContents,
  type WebContentsView,
} from 'electron';
import { ImportChannel, type BrowserImportResult } from '../../shared/types.js';
import { getLocale } from '../../shared/i18n.js';
import { loadRenderer } from '../app/dev-renderer.js';
import { createOverlayView, raiseToTop } from './overlay-view.js';

interface ImportScreenOptions {
  preload: string;
  page: string;
  run: (name: string) => Promise<BrowserImportResult>;
  pageArea: (window: BaseWindow) => Rectangle | null;
}

interface OpenScreen {
  window: BaseWindow;
  view: WebContentsView;
  browsers: readonly string[];
  returnFocus: WebContents | null;
}

export class ImportScreen {
  private current: OpenScreen | null = null;

  constructor(private readonly options: ImportScreenOptions) {
    ipcMain.on(ImportChannel.close, this.onClose);
    ipcMain.handle(ImportChannel.run, (event, name: unknown) => {
      if (event.sender !== this.current?.view.webContents) throw new Error('Not the import screen');
      if (typeof name !== 'string' || !this.current.browsers.includes(name)) throw new Error('Unknown browser');
      return this.options.run(name);
    });
  }

  async open(window: BaseWindow, browsers: readonly string[], returnFocus: WebContents | null): Promise<void> {
    if (this.current || window.isDestroyed()) return;
    const view = createOverlayView(this.options.preload);
    const contents = view.webContents;
    this.current = { window, view, browsers, returnFocus };
    window.contentView.addChildView(view);
    window.on('resize', this.fit);
    window.once('closed', this.close);
    this.fit();
    try {
      await loadRenderer(contents, this.options.page, { lang: getLocale() });
      if (this.current?.view !== view || contents.isDestroyed()) return;
      this.sendArea();
      contents.send(ImportChannel.open, browsers);
      contents.focus();
    } catch (error) {
      console.warn('[import] could not open the import screen:', error);
      if (this.current?.view === view) this.close();
    }
  }

  updateArea(window: BaseWindow): void {
    if (this.current?.window === window) this.fit();
  }

  keepOnTop(window: BaseWindow): void {
    if (this.current?.window === window) raiseToTop(window, this.current.view);
  }

  destroy(): void {
    ipcMain.off(ImportChannel.close, this.onClose);
    ipcMain.removeHandler(ImportChannel.run);
    this.close();
  }

  private readonly close = (): void => {
    const current = this.current;
    if (!current) return;
    this.current = null;
    const { window, view, returnFocus } = current;
    if (!window.isDestroyed()) {
      window.off('resize', this.fit);
      window.off('closed', this.close);
      window.contentView.removeChildView(view);
    }
    if (!view.webContents.isDestroyed()) view.webContents.close();
    if (returnFocus && !returnFocus.isDestroyed()) returnFocus.focus();
  };

  private readonly fit = (): void => {
    const current = this.current;
    if (!current || current.window.isDestroyed()) return;
    const { width, height } = current.window.getContentBounds();
    current.view.setBounds({ x: 0, y: 0, width, height });
    this.sendArea();
  };

  private sendArea(): void {
    const current = this.current;
    const area = current && this.options.pageArea(current.window);
    if (area && !current.view.webContents.isDestroyed()) current.view.webContents.send(ImportChannel.area, area);
  }

  private readonly onClose = (event: IpcMainEvent): void => {
    if (event.sender === this.current?.view.webContents) this.close();
  };
}
