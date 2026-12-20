import { type BaseWindow, type Rectangle, type WebContentsView } from 'electron';
import { closeWhenIdle, createOverlayView } from './overlay-view.js';

// A small page laid over the window for a moment, such as the back and forward hint or a page notice. The page
// defines window.show(argument), which plays its own animation for visibleMs.
export class TransientOverlay {
  private view: WebContentsView | null = null;
  private loaded: Promise<void> = Promise.resolve();
  private idle: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private shown = false;
  private running = false;
  private next: unknown = null;

  constructor(
    private readonly window: BaseWindow,
    private readonly page: string,
    private readonly visibleMs: number,
    private readonly loadError: string,
    private readonly createView: () => WebContentsView = () => createOverlayView(),
  ) {}

  show(bounds: Rectangle, argument: unknown, visibleMs = this.visibleMs): void {
    const view = this.place(bounds);
    this.next = null;
    this.timer = setTimeout(() => this.hide(), visibleMs + 50);
    void this.loaded.then(() => {
      if (this.shown && this.view === view && !view.webContents.isDestroyed()) {
        void view.webContents.executeJavaScript(`window.show(${JSON.stringify(argument)})`).catch(() => {});
      }
    });
  }

  /** Stays until the next show(). Calls that come faster than the page draws skip to the latest. */
  hold(bounds: Rectangle, argument: unknown): void {
    if (!this.shown || this.timer) this.place(bounds);
    this.next = argument;
    void this.runNext();
  }

  /** Loads the page ahead of a likely hold(), which would otherwise miss its first frames. */
  warm(): void {
    if (this.shown) return;
    this.ensureView();
    this.idle = closeWhenIdle(this.idle, () => this.destroy());
  }

  destroy(): void {
    this.hide();
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    if (this.view && !this.view.webContents.isDestroyed()) this.view.webContents.close();
    this.view = null;
  }

  private place(bounds: Rectangle): WebContentsView {
    const view = this.ensureView();
    view.setBounds(bounds);
    this.window.contentView.addChildView(view);
    this.shown = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    return view;
  }

  private async runNext(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await this.loaded;
    while (this.next !== null && this.shown && this.view && !this.view.webContents.isDestroyed()) {
      const argument = this.next;
      this.next = null;
      await this.view.webContents.executeJavaScript(`window.show(${JSON.stringify(argument)})`).catch(() => {});
    }
    this.running = false;
  }

  private hide(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.shown || !this.view) return;
    this.shown = false;
    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(this.view);
    this.idle = closeWhenIdle(this.idle, () => this.destroy());
  }

  private ensureView(): WebContentsView {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    if (this.view) return this.view;
    const view = this.createView();
    this.view = view;
    this.loaded = view.webContents
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(this.page)}`)
      .catch((error: unknown) => {
        console.warn(this.loadError, error);
      });
    return view;
  }
}
