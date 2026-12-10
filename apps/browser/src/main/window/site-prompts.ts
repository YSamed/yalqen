import {
  ipcMain,
  type BaseWindow,
  type IpcMainEvent,
  type MenuItemConstructorOptions,
  type Rectangle,
  type WebContents,
  type WebContentsView,
} from 'electron';
import {
  SitePromptChannel,
  type AnchorRect,
  type SitePromptBadge,
  type SitePromptRequest,
} from '../../shared/types.js';
import { getLocale, t } from '../../shared/i18n.js';
import { loadRenderer } from '../app/dev-renderer.js';
import { cardMenu } from './card-menu.js';
import { createOverlayView, raiseToTop } from './overlay-view.js';

export interface SitePromptWindow {
  window: BaseWindow;
  active: boolean;
  pageArea: Rectangle;
  favicon: string | null;
  tint: string | null;
}

interface SitePromptsOptions {
  preload: string;
  page: string;
  windowFor: (contents: WebContents) => SitePromptWindow | null;
  changed: (contents: WebContents) => void;
  openSettings: () => void;
}

interface Pending {
  id: number;
  contents: WebContents;
  request: SitePromptRequest;
  shown: boolean;
  resolve: (action: string | null) => void;
  stop: () => void;
}

interface Overlay {
  window: BaseWindow;
  view: WebContentsView;
  owner: WebContents;
  pending: Pending | null;
  picks: Map<number, () => void> | null;
}

// A page in fullscreen has no address bar to hang the bubble from, so it opens over the page corner instead.
const NO_CHIP_FALLBACK_MS = 600;
const PAGE_CORNER_INSET = 12;

export class SitePrompts {
  private readonly pending = new Map<WebContents, Pending>();
  private readonly queues = new Map<WebContents, Promise<unknown>>();
  private overlay: Overlay | null = null;
  private nextId = 1;

  constructor(private readonly options: SitePromptsOptions) {
    ipcMain.on(SitePromptChannel.answer, this.onAnswer);
    ipcMain.on(SitePromptChannel.dismiss, this.onDismiss);
    ipcMain.on(SitePromptChannel.settings, this.onSettings);
    ipcMain.on(SitePromptChannel.pick, this.onPick);
  }

  // Requests from one tab wait for each other; other tabs ask at the same time behind their own chips.
  // Contents outside a browser window get null, so the caller falls back to a native dialog.
  // A queued request whose answer arrived meanwhile (stillNeeded false) settles with null without showing.
  ask(
    contents: WebContents,
    request: SitePromptRequest,
    stillNeeded: () => boolean = () => true,
  ): Promise<string | null> | null {
    if (contents.isDestroyed() || !this.options.windowFor(contents)) return null;
    const answer = (this.queues.get(contents) ?? Promise.resolve()).then(() =>
      stillNeeded() ? this.wait(contents, request) : null,
    );
    const settled = answer.catch(() => null);
    this.queues.set(contents, settled);
    void settled.finally(() => {
      if (this.queues.get(contents) === settled) this.queues.delete(contents);
    });
    return settled;
  }

  badgeFor(contents: WebContents | null): SitePromptBadge | null {
    const pending = contents ? this.pending.get(contents) : undefined;
    return pending ? { id: pending.id, icons: pending.request.badge, open: this.overlay?.pending === pending } : null;
  }

  open(contents: WebContents | null, anchor: AnchorRect, auto: boolean): void {
    const pending = contents ? this.pending.get(contents) : undefined;
    if (!pending || (auto && pending.shown)) return;
    const host = this.options.windowFor(pending.contents);
    if (!host || !host.active) return;
    pending.shown = true;
    this.showPending(host, pending, anchor);
  }

  // Shows a native menu template as a card under the anchor; false when the tab cannot host it, so the caller pops the native menu.
  menu(contents: WebContents | null, anchor: AnchorRect, template: MenuItemConstructorOptions[]): boolean {
    const host = contents && !contents.isDestroyed() ? this.options.windowFor(contents) : null;
    if (!contents || !host?.active) return false;
    const { items, picks } = cardMenu(template);
    this.show(host, contents, null, picks, (view) =>
      view.send(SitePromptChannel.menu, { anchor, tint: host.tint, items }),
    );
    return true;
  }

  close(window: BaseWindow): void {
    if (this.overlay?.window === window) this.hide();
  }

  // Runs on every tab change, so a bubble never stays over a tab it does not belong to.
  keepOnTop(window: BaseWindow): void {
    const overlay = this.overlay;
    if (overlay?.window !== window) return;
    if (this.options.windowFor(overlay.owner)?.active) raiseToTop(window, overlay.view);
    else this.hide();
  }

  destroy(): void {
    ipcMain.off(SitePromptChannel.answer, this.onAnswer);
    ipcMain.off(SitePromptChannel.dismiss, this.onDismiss);
    ipcMain.off(SitePromptChannel.settings, this.onSettings);
    ipcMain.off(SitePromptChannel.pick, this.onPick);
    this.hide();
    for (const contents of [...this.pending.keys()]) this.finish(contents, null);
  }

  private wait(contents: WebContents, request: SitePromptRequest): Promise<string | null> {
    if (contents.isDestroyed()) return Promise.resolve(null);
    return new Promise((resolve) => {
      const end = () => this.finish(contents, null);
      const navigated = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
        if (details.isMainFrame && !details.isSameDocument) end();
      };
      const fallback = setTimeout(() => {
        const pending = this.pending.get(contents);
        const host = pending && !pending.shown ? this.options.windowFor(contents) : null;
        if (!pending || !host?.active) return;
        pending.shown = true;
        const { x, y } = host.pageArea;
        this.showPending(host, pending, { x: x + PAGE_CORNER_INSET, y: y + PAGE_CORNER_INSET, width: 0, height: 0 });
      }, NO_CHIP_FALLBACK_MS);
      fallback.unref();
      contents.once('destroyed', end);
      contents.on('did-start-navigation', navigated);
      this.pending.set(contents, {
        id: this.nextId++,
        contents,
        request,
        shown: false,
        resolve,
        stop: () => {
          clearTimeout(fallback);
          contents.off('destroyed', end);
          contents.off('did-start-navigation', navigated);
        },
      });
      this.options.changed(contents);
    });
  }

  private finish(contents: WebContents, action: string | null): void {
    const pending = this.pending.get(contents);
    if (!pending) return;
    this.pending.delete(contents);
    pending.stop();
    if (this.overlay?.pending === pending) this.hide();
    pending.resolve(action);
    if (!contents.isDestroyed()) this.options.changed(contents);
  }

  private showPending(host: SitePromptWindow, pending: Pending, anchor: AnchorRect): void {
    this.show(host, pending.contents, pending, null, (view) =>
      view.send(SitePromptChannel.open, {
        ...pending.request,
        anchor,
        favicon: host.favicon,
        tint: host.tint,
        settingsLabel: t('sitePrompt.siteSettings'),
      }),
    );
  }

  private show(
    host: SitePromptWindow,
    owner: WebContents,
    pending: Pending | null,
    picks: Map<number, () => void> | null,
    send: (view: WebContents) => void,
  ): void {
    this.hide();
    const view = createOverlayView(this.options.preload);
    const contents = view.webContents;
    this.overlay = { window: host.window, view, owner, pending, picks };
    host.window.contentView.addChildView(view);
    host.window.on('resize', this.fit);
    host.window.once('closed', this.hide);
    this.fit();
    this.options.changed(owner);
    void loadRenderer(contents, this.options.page, { lang: getLocale() })
      .then(() => {
        if (this.overlay?.view !== view || contents.isDestroyed()) return;
        send(contents);
        contents.focus();
      })
      .catch(this.hide);
  }

  private readonly hide = (): void => {
    const overlay = this.overlay;
    if (!overlay) return;
    this.overlay = null;
    const { window, view, owner } = overlay;
    if (!window.isDestroyed()) {
      window.off('resize', this.fit);
      window.off('closed', this.hide);
      window.contentView.removeChildView(view);
    }
    if (!view.webContents.isDestroyed()) view.webContents.close();
    if (!owner.isDestroyed()) {
      owner.focus();
      this.options.changed(owner);
    }
  };

  private readonly fit = (): void => {
    const overlay = this.overlay;
    if (!overlay || overlay.window.isDestroyed()) return;
    const { width, height } = overlay.window.getContentBounds();
    overlay.view.setBounds({ x: 0, y: 0, width, height });
  };

  private fromOverlay(event: IpcMainEvent): Overlay | null {
    return this.overlay && event.sender === this.overlay.view.webContents ? this.overlay : null;
  }

  private readonly onAnswer = (event: IpcMainEvent, action: unknown): void => {
    const pending = this.fromOverlay(event)?.pending;
    if (pending && typeof action === 'string' && pending.request.actions.some((item) => item.id === action))
      this.finish(pending.contents, action);
  };

  private readonly onDismiss = (event: IpcMainEvent): void => {
    const overlay = this.fromOverlay(event);
    if (!overlay) return;
    if (overlay.pending?.request.dismissAs) this.finish(overlay.pending.contents, overlay.pending.request.dismissAs);
    else this.hide();
  };

  // The card closes first, so a confirm dialog or window the item opens is not left under it.
  private readonly onPick = (event: IpcMainEvent, id: unknown): void => {
    const run = typeof id === 'number' ? this.fromOverlay(event)?.picks?.get(id) : undefined;
    if (!run) return;
    this.hide();
    run();
  };

  private readonly onSettings = (event: IpcMainEvent): void => {
    if (!this.fromOverlay(event)) return;
    this.hide();
    this.options.openSettings();
  };
}
