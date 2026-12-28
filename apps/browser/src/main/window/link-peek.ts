import type {
  BaseWindow,
  HandlerDetails,
  Point,
  Rectangle,
  WebContents,
  WebContentsView,
  WindowOpenHandlerResponse,
} from 'electron';
import { getLocale } from '../../shared/i18n.js';
import { peekLayout, peekOrigin, type PeekFrame } from '../../shared/link-peek.js';
import {
  PeekChannel,
  type AnchorRect,
  type PeekAction,
  type PeekColors,
  type PeekState,
  type TabId,
} from '../../shared/types.js';
import { isActivation, isPeekable, mayOpenWindow, opensPopup } from '../tabs/popups.js';
import { loadRenderer } from '../app/dev-renderer.js';
import { sanitizeAnchor } from '../extensions/extension-popup.js';
import { hasLinkHints } from '../pages/link-hints.js';
import { raiseToTop } from './overlay-view.js';

const CLOSE_FALLBACK_MS = 600;

// Electron drops a view's webContents once its page is destroyed, although the types say otherwise.
function liveContents(view: WebContentsView): WebContents | null {
  const contents = view.webContents as WebContents | undefined;
  return contents && !contents.isDestroyed() ? contents : null;
}

export interface PeekedPage {
  view: WebContentsView;
  url: string;
  title: string;
  isPrivate: boolean;
  developer?: boolean;
  interacted: boolean;
  activatedAt: number;
  edited: boolean;
}

/** Answers a window the page opens, as the tab it became. */
export type WindowOpener = (details: HandlerDetails) => WindowOpenHandlerResponse;

export interface PeekOwner {
  tabId: TabId | null;
  url: string;
}

export interface LinkPeekHost {
  window: BaseWindow;
  page: string;
  docked?: boolean;
  area: () => Rectangle;
  colors: (isPrivate: boolean) => PeekColors;
  cursor?: () => Point;
  canSplit?: () => boolean;
  createOverlay: () => WebContentsView;
  createPageView: (isPrivate: boolean, developer?: boolean) => WebContentsView;
  upgradeHttp: (url: string) => string | null;
  onPromote: (page: PeekedPage, split: boolean) => WindowOpener;
  onClosed: () => void;
  extensions?: () => PeekExtensions | null;
}

/** The extensions button in the header. */
export interface PeekExtensions {
  available(): boolean;
  openMenu(anchor: AnchorRect): void;
}

interface OpenPeek {
  owner: PeekOwner;
  url: string;
  isPrivate: boolean;
  developer: boolean;
  interacted: boolean;
  activatedAt: number;
  edited: boolean;
  page: WebContentsView;
  overlay: WebContentsView;
  title: string;
  ready: boolean;
  opened: boolean;
  frame: PeekFrame;
  dispose: () => void;
}

export class LinkPeek {
  private current: OpenPeek | null = null;
  private finishClosing: (() => void) | null = null;

  constructor(private readonly host: LinkPeekHost) {}

  get contents(): WebContents | null {
    return this.current?.opened ? liveContents(this.current.page) : null;
  }

  get isOpen(): boolean {
    return this.current !== null;
  }

  open(url: string, isPrivate: boolean, owner: PeekOwner, developer = false): void {
    if (!isPeekable(url) || this.host.window.isDestroyed()) return;
    this.close();
    const page = this.host.createPageView(isPrivate, developer);
    const overlay = this.host.createOverlay();
    const current: OpenPeek = {
      owner,
      url,
      isPrivate,
      developer,
      interacted: false,
      activatedAt: 0,
      edited: false,
      page,
      overlay,
      title: '',
      ready: false,
      opened: false,
      frame: { x: 0, y: 0 },
      dispose: () => {},
    };
    this.current = current;
    current.dispose = this.listen(current);
    this.go(current, url);
    const area = this.host.area();
    overlay.setBounds(area);
    const origin = peekOrigin(this.host.cursor?.() ?? { x: -1, y: -1 }, area);
    void loadRenderer(overlay.webContents, this.host.page, {
      lang: getLocale(),
      x: String(origin.x),
      y: String(origin.y),
      ...(this.host.docked && { docked: '1' }),
    })
      .then(() => {
        if (this.current !== current || this.host.window.isDestroyed()) return;
        current.ready = true;
        this.host.window.contentView.addChildView(overlay);
        this.layout();
        this.push(current);
        overlay.webContents.focus();
      })
      .catch(() => {
        if (this.current === current) this.close();
      });
  }

  close(): void {
    this.finishClosing?.();
    const current = this.current;
    if (!current) return;
    this.release(current);
    for (const view of [current.page, current.overlay]) liveContents(view)?.close();
    this.host.onClosed();
  }

  // The card shrinks back to the link, so the overlay outlives the page for the length of that animation.
  dismiss(): void {
    const current = this.current;
    if (!current?.ready || this.host.docked || !liveContents(current.overlay)) {
      this.close();
      return;
    }
    this.send(current, true);
    this.current = null;
    current.dispose();
    const { window } = this.host;
    const { webContents } = current.overlay;
    if (!window.isDestroyed()) window.contentView.removeChildView(current.page);
    liveContents(current.page)?.close();
    const finish = () => {
      if (this.finishClosing !== finish) return;
      this.finishClosing = null;
      clearTimeout(fallback);
      if (!window.isDestroyed()) window.contentView.removeChildView(current.overlay);
      if (!webContents.isDestroyed()) webContents.close();
    };
    const fallback = setTimeout(finish, CLOSE_FALLBACK_MS);
    this.finishClosing = finish;
    webContents.on('ipc-message', (_event, channel, action: PeekAction) => {
      if (channel === PeekChannel.action && action === 'closed') finish();
    });
    this.host.onClosed();
  }

  reload(): void {
    this.current?.page.webContents.reload();
  }

  promote(split = false): WindowOpener | null {
    const current = this.current;
    if (!current) return null;
    this.release(current);
    const { webContents } = current.page;
    liveContents(current.overlay)?.close();
    return this.host.onPromote(
      {
        view: current.page,
        url: webContents.getURL() || current.url,
        title: webContents.getTitle() || current.title,
        isPrivate: current.isPrivate,
        developer: current.developer,
        interacted: current.interacted,
        activatedAt: current.activatedAt,
        edited: current.edited,
      },
      split,
    );
  }

  closeUnless(owner: PeekOwner): void {
    if (this.current && (this.current.owner.tabId !== owner.tabId || this.current.owner.url !== owner.url))
      this.close();
  }

  relayout(): void {
    this.layout();
  }

  keepOnTop(): void {
    const current = this.current;
    if (!current?.ready || this.host.window.isDestroyed()) return;
    raiseToTop(this.host.window, current.overlay);
    if (current.opened) raiseToTop(this.host.window, current.page);
  }

  private showPage(current: OpenPeek): void {
    if (this.current !== current || !current.ready || current.opened || this.host.window.isDestroyed()) return;
    current.opened = true;
    this.host.window.contentView.addChildView(current.page);
    this.layout();
    current.page.webContents.focus();
  }

  private run(current: OpenPeek, action: PeekAction): void {
    const { webContents } = current.page;
    switch (action) {
      case 'back':
        webContents.navigationHistory.goBack();
        break;
      case 'forward':
        webContents.navigationHistory.goForward();
        break;
      case 'reload':
        this.reload();
        break;
      case 'split':
        if (this.host.canSplit?.()) this.promote(true);
        break;
      case 'promote':
        this.promote();
        break;
      case 'close':
        this.dismiss();
        break;
      case 'opened':
        this.showPage(current);
        break;
    }
  }

  private setFrame(current: OpenPeek, { x, y, width, height }: PeekFrame): void {
    if (this.host.docked || ![x, y, width ?? 0, height ?? 0].every(Number.isFinite)) return;
    current.frame = { x, y, width, height };
    this.layout();
  }

  private release(current: OpenPeek): void {
    this.current = null;
    current.dispose();
    const { window } = this.host;
    if (window.isDestroyed()) return;
    window.contentView.removeChildView(current.page);
    window.contentView.removeChildView(current.overlay);
  }

  private go(current: OpenPeek, url: string): void {
    void current.page.webContents.loadURL(this.host.upgradeHttp(url) ?? url).catch(() => {});
  }

  private listen(current: OpenPeek): () => void {
    const disposers: (() => void)[] = [];
    const listenOn = (contents: WebContents) =>
      ((event: string, listener: (...args: never[]) => void) => {
        contents.on(event as never, listener);
        disposers.push(() => contents.off(event as never, listener));
        return contents;
      }) as unknown as WebContents['on'];
    const page = current.page.webContents;
    const onPage = listenOn(page);
    const onOverlay = listenOn(current.overlay.webContents);

    onPage('before-input-event', (event, input) => {
      if (this.host.docked || input.type !== 'keyDown' || input.key !== 'Escape' || hasLinkHints(page)) return;
      event.preventDefault();
      this.dismiss();
    });
    onPage('input-event', (_event, input) => {
      if (isActivation(input.type)) {
        current.interacted = true;
        current.activatedAt = Date.now();
      }
      if (input.type === 'char') current.edited = true;
    });
    onPage('will-navigate', (event) => {
      const upgraded = this.host.upgradeHttp(event.url);
      if (isPeekable(event.url) && !upgraded) return;
      event.preventDefault();
      if (upgraded) this.go(current, upgraded);
    });
    onPage('will-redirect', (event) => {
      if (event.isMainFrame && (!isPeekable(event.url) || this.host.upgradeHttp(event.url))) event.preventDefault();
    });
    onPage('page-title-updated', (_event, title) => {
      current.title = title;
      this.push(current);
    });
    onPage('did-start-loading', () => this.push(current));
    onPage('did-stop-loading', () => this.push(current));
    onPage('did-navigate', () => this.push(current));
    onPage('did-navigate-in-page', () => this.push(current));
    onPage('destroyed', () => this.close());
    onPage('render-process-gone', () => this.close());
    onOverlay('ipc-message', (_event, channel, message: unknown) => {
      if (channel === PeekChannel.action) this.run(current, message as PeekAction);
      else if (channel === PeekChannel.frame) this.setFrame(current, message as PeekFrame);
      else if (channel === PeekChannel.extensions) this.host.extensions?.()?.openMenu(sanitizeAnchor(message));
    });
    page.setWindowOpenHandler((details) => {
      const { url, disposition, features } = details;
      if (opensPopup(disposition, features, url)) {
        if (!mayOpenWindow(current.activatedAt, Date.now(), false)) return { action: 'deny' };
        return this.promote()?.(details) ?? { action: 'deny' };
      }
      if (isPeekable(url)) this.go(current, url);
      return { action: 'deny' };
    });
    return () => {
      for (const dispose of disposers) dispose();
    };
  }

  private layout(): void {
    const current = this.current;
    if (!current?.ready) return;
    const area = this.host.area();
    const { body } = peekLayout(area.width, area.height, this.host.docked ? 0 : undefined, current.frame);
    current.overlay.setBounds(area);
    current.page.setBounds({ x: area.x + body.x, y: area.y + body.y, width: body.width, height: body.height });
  }

  private push(current: OpenPeek): void {
    if (current.ready && liveContents(current.overlay) && liveContents(current.page)) this.send(current, false);
  }

  private send(current: OpenPeek, closing: boolean): void {
    const page = current.page.webContents;
    const url = page.getURL() || current.url;
    const state: PeekState = {
      ...this.host.colors(current.isPrivate),
      title: current.title || url,
      url,
      loading: page.isLoading(),
      canGoBack: page.navigationHistory.canGoBack(),
      canGoForward: page.navigationHistory.canGoForward(),
      canSplit: this.host.canSplit?.() ?? false,
      hasExtensions: this.host.extensions?.()?.available() ?? false,
      closing,
    };
    current.overlay.webContents.send(PeekChannel.update, state);
  }
}
