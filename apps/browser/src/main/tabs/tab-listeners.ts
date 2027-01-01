import {
  net,
  type HandlerDetails,
  type WebContents,
  type WebContentsView,
  type WindowOpenHandlerResponse,
} from 'electron';
import { t } from '../../shared/i18n.js';
import { NEW_TAB_URL, PageChannel } from '../../shared/types.js';
import { unreadCount } from '../../shared/unread.js';
import { withoutHash } from '../address-bar/url.js';
import { NO_OVERRIDES } from '../devtools/page-overrides.js';
import type { PausedRequest } from '../devtools/request-rules.js';
import { isSameVisit } from '../library/history.js';
import {
  describeError,
  ERR_ABORTED,
  ERR_INTERNET_DISCONNECTED,
  errorPageScript,
  isCertificateError,
  isProxyError,
  neverAsked,
  type ProxySource,
} from '../pages/error-page.js';
import { internalNavigation, isAllowedFrom } from '../pages/internal-navigation.js';
import { appLinkScheme } from '../privacy/app-links.js';
import { PROCEED_URL } from '../privacy/certificates.js';
import { PROCEED_HTTP_URL } from '../privacy/https-only.js';
import { PROCEED_THREAT_URL } from '../privacy/threat-guard.js';
import { isActivation, mayOpenWindow, opensInPlace, opensPeek } from './popups.js';
import { answerPausedRequest, needsDebugger, rulesFor } from './tab-overrides.js';
import { pageWebPreferences } from './page-view.js';
import { sideButtonBounceFilter } from './side-button-bounce.js';
import { captureHistory, liveContents, type Tab } from './tab.js';
import { listenForArticles } from './tab-reader.js';
import type { TabManagerOptions } from './tab-manager-options.js';
import type { TabMedia } from './tab-media.js';
import type { PageColorSampler } from './page-color-sampler.js';
import { runInternalNavigation } from './tab-navigation.js';
import type { TabPins } from './tab-pins.js';
import type { TabObservation } from './tab-observation.js';
import type { TabManager } from './tabs.js';

export type Listen = WebContents['on'];

const MAX_PINCH_ZOOM = 3;
// Not no-drag: that makes every element a region the page collects and sends to the main process on each layout.
const NO_PAGE_DRAG_CSS = '* { -webkit-app-region: initial !important; }';
// Samples at most this often while the page scrolls, plus once after it stops.
const SCROLL_COLOR_INTERVAL_MS = 120;
const SCROLL_COLOR_SETTLE_MS = 200;
const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown']);

export function focusNewTabSearch(contents: WebContents): void {
  contents.focus();
  contents
    .executeJavaScript("{ const field = document.getElementById('q'); field?.focus(); field?.select(); }")
    .catch(() => undefined);
}

// What the page listeners reach inside a TabManager. The manager builds it once and keeps it current.
export interface TabListenerContext {
  readonly active: TabManager['active'];
  activeId: TabManager['activeId'];
  readonly changed: TabManager['changed'];
  readonly close: TabManager['close'];
  readonly destroyView: TabManager['destroyView'];
  devToolsEnded(tab: Tab): void;
  readonly find: TabManager['find'];
  readonly freezer: TabManager['freezer'];
  readonly pins: Pick<TabPins, 'keepsPinnedHome' | 'leavePinned' | 'peeksFromFavorite' | 'peeksLinks'>;
  readonly playback: TabMedia;
  readonly colors: PageColorSampler;
  readonly navigations: TabManager['navigations'];
  readonly open: TabManager['open'];
  readonly openChild: TabManager['openChild'];
  readonly options: TabManagerOptions;
  readonly pageBackground: TabManager['pageBackground'];
  readonly placement: TabManager['placement'];
  readonly routeAppNavigation: TabManager['routeAppNavigation'];
  reopenClosed(id: string): void;
  readonly searchFocusPending: TabManager['searchFocusPending'];
  selectionAnchor: TabManager['selectionAnchor'];
  readonly showVisible: TabManager['showVisible'];
  readonly shown: TabManager['shown'];
  readonly observation: Pick<TabObservation, 'syncAgentFor' | 'traceHeaders'>;
  readonly syncNewTabMarkColor: TabManager['syncNewTabMarkColor'];
  readonly translation: TabManager['translation'];
  readonly zoomView: TabManager['zoomView'];
}

export function attachTabListeners(
  c: TabListenerContext,
  tab: Tab,
  view: WebContentsView,
  listen: Listen,
  disposers: (() => void)[],
): void {
  listenForInput(c, tab, view, listen);
  listenForPageChrome(c, tab, view, listen);
  listenForWindowRequests(c, tab, view.webContents, listen);
  listenForPageState(c, tab, view, listen);
  listenForLoads(c, tab, view, listen, disposers);
  listenForArticles(c, tab, view.webContents, listen);
}

// Mid-scroll, a color must show in two reads in a row, so content sliding under the toolbar does not flicker it.
function scrollColorSampler(c: TabListenerContext, tab: Tab, view: WebContentsView): () => void {
  let capturing = false;
  let lastCapture = 0;
  let candidate: string | null | undefined;
  let trailing: ReturnType<typeof setTimeout> | undefined;
  const capture = (settled: boolean) => {
    if (tab.id !== c.activeId) return;
    if (capturing) {
      if (settled) trailing = setTimeout(() => capture(true), SCROLL_COLOR_INTERVAL_MS);
      return;
    }
    capturing = true;
    lastCapture = Date.now();
    void c.colors
      .readPageColor(tab, view)
      .then((color) => {
        if (color === undefined) return;
        if (settled || color === candidate) c.colors.setPageColor(tab, color);
        candidate = color === tab.pageColor ? undefined : color;
      })
      .finally(() => (capturing = false));
  };
  return () => {
    clearTimeout(trailing);
    trailing = setTimeout(() => capture(true), SCROLL_COLOR_SETTLE_MS);
    if (Date.now() - lastCapture >= SCROLL_COLOR_INTERVAL_MS) capture(false);
  };
}

function listenForInput(c: TabListenerContext, tab: Tab, view: WebContentsView, listen: Listen): void {
  const contents = view.webContents;
  const sampleAfterScroll = scrollColorSampler(c, tab, view);
  listen('before-input-event', (_event, input) => {
    const modifier = input.control || input.meta || input.alt || input.shift;
    if (input.type === 'keyDown' && input.key === 'Escape' && !modifier && tab.loading) contents.stop();
    if (input.type === 'keyDown' && SCROLL_KEYS.has(input.key)) sampleAfterScroll();
  });
  const bouncedSideButton = sideButtonBounceFilter();
  listen('before-mouse-event', (event, mouse) => {
    if (bouncedSideButton(mouse.type, mouse.button)) event.preventDefault();
  });
  // A left-button drag covers the scrollbar thumb.
  listen('input-event', (_event, input) => {
    if (input.type === 'mouseWheel' || (input.type === 'mouseMove' && input.modifiers?.includes('leftbuttondown'))) {
      sampleAfterScroll();
    }
    // A click can repaint the page without a navigation, as a site's own dark mode button does.
    if (input.type === 'mouseUp') c.colors.samplePageColor(tab, view);
  });

  const allowPinch = () => void contents.setVisualZoomLevelLimits(1, MAX_PINCH_ZOOM).catch(() => {});
  allowPinch();
  listen('did-navigate', allowPinch);

  const activatePane = () => {
    if (tab.id === c.activeId || !c.shown.includes(tab)) return;
    c.activeId = tab.id;
    c.selectionAnchor = tab.id;
    c.changed();
  };
  listen('focus', activatePane);

  listen('ipc-message', (event, channel, distance) => {
    // A pane that already holds focus fires no focus event, so a press must activate it too.
    if (channel === PageChannel.pointerDown) return activatePane();
    if (channel !== PageChannel.swipe || event.senderFrame !== contents.mainFrame || tab.id !== c.activeId) return;
    if (typeof distance === 'number' && Number.isFinite(distance)) c.options.onPageSwipe(distance);
  });

  listen('zoom-changed', (_event, direction) => c.zoomView(tab, view, direction === 'in' ? 1 : -1));
}

export function tryFocusSearch(c: TabListenerContext, tab: Tab, retryOnWindowFocus: boolean): void {
  const contents = liveContents(tab);
  const wanted = contents !== null && tab.id === c.activeId && tab.url === NEW_TAB_URL;
  const windowFocused = c.options.window.isFocused();
  const allowed = windowFocused && (c.options.mayFocusPage?.() ?? true);
  if (wanted && !windowFocused && retryOnWindowFocus) {
    c.searchFocusPending.set(tab.id, 'ready');
    return;
  }
  c.searchFocusPending.delete(tab.id);
  if (wanted && allowed) focusNewTabSearch(contents);
}

export function listenForPageChrome(c: TabListenerContext, tab: Tab, view: WebContentsView, listen: Listen): void {
  const contents = view.webContents;
  listen('dom-ready', () => {
    if (c.searchFocusPending.get(tab.id) === 'loading') tryFocusSearch(c, tab, true);
    c.syncNewTabMarkColor(tab);
    // Electron honors -webkit-app-region in pages (Chrome ignores it), so sites built for their own desktop apps turn into window drag areas.
    void contents.insertCSS(NO_PAGE_DRAG_CSS, { cssOrigin: 'user' }).catch(() => {});
  });
  listen('did-navigate', (_event, url) => {
    tab.edited = false;
    tab.interacted = false;
    view.setBackgroundColor(c.pageBackground(url));
    const factor = c.options.zoomFor(url, tab.isPrivate);
    if (Math.abs(contents.getZoomFactor() - factor) > 0.001) contents.setZoomFactor(factor);
  });

  listen('context-menu', (_event, params) => c.options.onContextMenu(contents, params));

  listen('found-in-page', (_event, result) => {
    if (tab.id !== c.activeId || result.matches === undefined) return;
    c.options.onFindResult({ active: result.activeMatchOrdinal ?? 0, matches: result.matches });
  });

  listen('enter-html-full-screen', () => {
    tab.fullScreen = true;
    c.showVisible();
    c.options.onHtmlFullScreenChange();
  });
  listen('leave-html-full-screen', () => {
    tab.fullScreen = false;
    c.showVisible();
    c.options.onHtmlFullScreenChange();
  });
}

/** Cancels a navigation that the app handles itself, or that would take a pinned tab off its site. */
function diverted(c: TabListenerContext, tab: Tab, event: { url: string; preventDefault(): void }): boolean {
  const routed = c.routeAppNavigation(tab, event.url);
  if (!routed && !c.pins.keepsPinnedHome(tab, event.url)) return false;
  event.preventDefault();
  if (!routed) c.pins.leavePinned(tab, event.url);
  return true;
}

function listenForWindowRequests(c: TabListenerContext, tab: Tab, contents: WebContents, listen: Listen): void {
  listen('will-prevent-unload', (event) => {
    if (event.defaultPrevented) return;
    if (!tab.interacted || c.options.confirmUnload(tab)) event.preventDefault();
  });
  listen('will-navigate', (event) => {
    if (diverted(c, tab, event)) return;
    // Only a click peeks: a favorite that sends itself to a login page must load it in place.
    if (mayOpenWindow(tab.activatedAt, Date.now(), false) && c.pins.peeksFromFavorite(tab, event.url)) {
      event.preventDefault();
      c.options.onPeek(event.url, tab.isPrivate, tab.developer);
      return;
    }
    const navigation = internalNavigation(event.url);
    if (navigation) {
      event.preventDefault();
      if (isAllowedFrom(navigation, contents.getURL()))
        runInternalNavigation(c.options, c.reopenClosed, tab, contents, navigation);
      return;
    }
    const upgraded = c.options.upgradeHttp(event.url);
    if (!upgraded) return;
    event.preventDefault();
    tab.upgrade = { https: upgraded, http: event.url };
    void contents.loadURL(upgraded);
  });
  listen('input-event', (_event, input) => {
    if (input.type === 'mouseDown') c.options.onPagePress?.();
    if (isActivation(input.type)) {
      tab.activatedAt = Date.now();
      tab.interacted = true;
    }
    if (input.type === 'char') tab.edited = true;
  });
  contents.setWindowOpenHandler((details) => answerWindowOpen(c, tab, contents, details));
}

export function answerWindowOpen(
  c: TabListenerContext,
  tab: Tab,
  contents: WebContents,
  { url, disposition, features, referrer, postBody }: HandlerDetails,
): WindowOpenHandlerResponse {
  if (appLinkScheme(url)) {
    c.options.onAppLink?.(contents, url, tab.isPrivate);
    return { action: 'deny' };
  }
  if (
    mayOpenWindow(
      tab.activatedAt,
      Date.now(),
      c.options.popupsAllowed(contents.getURL(), tab.isPrivate, contents.session),
    )
  ) {
    tab.activatedAt = 0;
    const leavesHome =
      disposition === 'foreground-tab' &&
      features === '' &&
      ((c.pins.keepsPinnedHome(tab, url) && c.pins.peeksLinks(tab)) || c.pins.peeksFromFavorite(tab, url));
    if (opensPeek(disposition, features, url) || leavesHome) {
      c.options.onPeek(url, tab.isPrivate, tab.developer);
      return { action: 'deny' };
    }
    const background = disposition === 'background-tab' && c.options.openLinksInBackground?.() === true;
    if (opensInPlace(url) && !c.options.upgradeHttp(url)) {
      // Pages opened with window.open become tabs too, so they need the tab preload and its early dark theme.
      const webPreferences = pageWebPreferences(
        c.options.pagePreload,
        c.options.darkStart?.() ?? false,
        c.options.openLinksInBackground?.() ?? false,
      );
      // Chromium would create this page from the visible one, so it would believe it is on screen and wait for frames
      // that never come. Created here it loads hidden, as in Chrome, and is laid out before it is shown. A form still
      // goes through Chromium, which sends it as the page's own request.
      if (background && !postBody && /^https?:/i.test(url)) {
        c.openChild(url, tab, undefined, webPreferences, background, referrer);
        return { action: 'deny' };
      }
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences },
        createWindow: (options) =>
          c.openChild(url, tab, (options as { webContents?: WebContents }).webContents, webPreferences, background),
      };
    }
    c.open(url, {
      activate: !background,
      isPrivate: tab.isPrivate,
      developer: tab.developer,
      openedBy: { id: tab.id, kind: 'child' },
    });
    return { action: 'deny' };
  }
  return { action: 'deny' };
}

function listenForPageState(c: TabListenerContext, tab: Tab, view: WebContentsView, listen: Listen): void {
  const contents = view.webContents;
  listen('destroyed', () => {
    setImmediate(() => {
      if (tab.view !== view || c.find(tab.id) !== tab) return;
      tab.detachListeners = null;
      c.destroyView(tab);
      c.close(tab.id);
    });
  });
  listen('page-title-updated', (_event, title) => {
    if (tab.url === contents.getURL()) c.options.onVisitTitle(tab.visitId, title, tab.visitSpace);
    void c.playback.refreshIfCurrent(tab.id);
    const unread = unreadCount(contents.getURL(), title, tab.unread);
    if (tab.title === title && tab.unread === unread) return;
    tab.title = title;
    tab.unread = unread;
    c.changed('lazy');
  });
  listen('page-favicon-updated', (_event, favicons) => {
    const faviconUrl = favicons[0] ?? null;
    if (faviconUrl && tab.url === contents.getURL()) c.options.onVisitFavicon(tab.visitId, faviconUrl, tab.visitSpace);
    if (tab.faviconUrl === faviconUrl) return;
    tab.faviconUrl = faviconUrl;
    c.changed('lazy');
  });
  listen('did-start-loading', () => {
    if (!tab.loading) tab.loadingSince = Date.now();
    tab.loading = true;
    c.changed();
  });
  listen('did-stop-loading', () => {
    tab.loading = false;
    tab.loadingSince = null;
    c.observation.syncAgentFor(tab, tab.url);
    c.options.onVisitTitle(tab.visitId, contents.getTitle(), tab.visitSpace);
    c.freezer.maybeFreeze(tab);
    c.changed();
  });
  listen('audio-state-changed', ({ audible }) => {
    if (audible || tab.soundAt) tab.soundAt = Date.now();
    const read = c.playback.audioChanged(tab.id, audible);
    if (!audible) void read.then(() => c.freezer.freezeAfterGap(tab));
    c.changed();
  });
  listen('media-started-playing', () => {
    tab.playingMedia++;
    void c.playback.refreshIfCurrent(tab.id);
  });
  listen('media-paused', () => {
    tab.playingMedia = Math.max(0, tab.playingMedia - 1);
    if (tab.soundAt) tab.soundAt = Date.now();
    void c.playback.refreshIfCurrent(tab.id);
    c.freezer.freezeAfterGap(tab);
  });
  listen('did-navigate', () => {
    tab.playingMedia = 0;
    tab.soundAt = 0;
    tab.readingAloud = false;
    tab.pip = false;
  });
  listen('devtools-closed', () => {
    c.devToolsEnded(tab);
    c.freezer.maybeFreeze(tab);
  });
  listen('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
    if (isMainFrame) c.options.threatGuard?.navigating(contents, url);
    if (!isMainFrame || isSameDocument) return;
    c.navigations.set(tab, (c.navigations.get(tab) ?? 0) + 1);
    c.observation.syncAgentFor(tab, url);
    const hadTranslationState = tab.translation !== 'idle' || tab.pageLanguage !== null;
    c.translation.reset(tab);
    if (hadTranslationState) c.changed();
  });
}

function listenForLoads(
  c: TabListenerContext,
  tab: Tab,
  view: WebContentsView,
  listen: Listen,
  disposers: (() => void)[],
): void {
  const contents = view.webContents;
  listen('will-redirect', (event) => {
    if (!event.isMainFrame || diverted(c, tab, event)) return;
    if (!c.options.upgradeHttp(event.url)) return;
    event.preventDefault();
    const http = event.url;
    void c.options.confirmHttpRedirect(http, contents).then((follow) => {
      if (!follow || tab.view !== view || contents.isDestroyed()) return;
      const load = () => {
        if (tab.view !== view || contents.isDestroyed()) return;
        tab.upgrade = null;
        void contents.loadURL(http);
      };
      if (contents.isLoading()) contents.once('did-stop-loading', load);
      else load();
    });
  });
  const updateUrl = (newVisit: boolean) => {
    tab.url = contents.getURL();
    tab.failed = false;
    tab.proxyFailures = 0;
    tab.upgrade = null;
    const title = contents.getTitle();
    if (title && title !== tab.title) tab.title = title;
    if (newVisit) {
      tab.visitSpace = tab.space;
      tab.visitId = tab.isPrivate ? null : c.options.onVisit(tab.url, tab.url, tab.space);
    }
    c.changed(true);
  };
  const onDebuggerDetach = () => {
    if (tab.view !== view || !needsDebugger(tab) || contents.isDestroyed()) return;
    tab.emulation = null;
    tab.overrides = NO_OVERRIDES;
    tab.agent = null;
    c.placement.place(tab, view);
    c.changed();
  };
  contents.debugger.on('detach', onDebuggerDetach);
  disposers.push(() => contents.debugger.off('detach', onDebuggerDetach));
  const onDebuggerMessage = (_event: Electron.Event, method: string, params: unknown) => {
    tab.agent?.handle(method, params);
    if (method !== 'Fetch.requestPaused' || contents.isDestroyed()) return;
    const paused = params as PausedRequest;
    answerPausedRequest(
      contents,
      rulesFor(tab, c.options.requestRules()),
      paused,
      c.observation.traceHeaders(tab, paused),
    );
  };
  contents.debugger.on('message', onDebuggerMessage);
  disposers.push(() => contents.debugger.off('message', onDebuggerMessage));
  listen('did-redirect-navigation', ({ url, isMainFrame }) => {
    if (isMainFrame) c.observation.syncAgentFor(tab, url);
  });
  listen('did-navigate', () => {
    updateUrl(true);
    c.observation.syncAgentFor(tab, tab.url);
    tab.agent?.timeline.navigation(tab.url);
  });
  let failure: string | null = null;
  let startedOn: ProxySource | undefined;
  listen('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) startedOn = c.options.proxySource?.();
  });
  listen('did-fail-load', (_event, error, name, url, isMainFrame) => {
    if (!isMainFrame || error === ERR_ABORTED) return;
    // Without internet the proxy cannot be reached either, but it is not to blame.
    const code = isProxyError(error) && !net.isOnline() ? ERR_INTERNET_DISCONNECTED : error;
    const upgrade = tab.upgrade;
    const threat = code === -20 ? c.options.threatGuard?.warning(contents, url) : null;
    if (threat) {
      failure = errorPageScript(
        c.options.pageTheme,
        code,
        'CERT Polska',
        url,
        `${PROCEED_THREAT_URL}${threat.token}`,
        false,
        { title: t('threats.pageTitle'), message: t('threats.pageMessage', { host: new URL(url).hostname }) },
      );
    } else if (upgrade && !neverAsked(code) && withoutHash(url) === withoutHash(upgrade.https)) {
      const token = c.options.httpsOnlyWarning(upgrade.https, upgrade.http);
      failure = errorPageScript(c.options.pageTheme, code, name, url, `${PROCEED_HTTP_URL}${token}`, true);
    } else {
      const token = isCertificateError(code) ? c.options.certificateToken(url) : null;
      // A proxy can take long to fail, and an extension may have let go of it by then.
      const source = startedOn === 'system' ? c.options.proxySource?.() : startedOn;
      const text = isProxyError(code) ? describeError(code, url, source) : undefined;
      failure = errorPageScript(
        c.options.pageTheme,
        code,
        name,
        url,
        token ? `${PROCEED_URL}${token}` : null,
        false,
        text,
      );
    }
    tab.url = url;
    tab.failed = true;
    if (isProxyError(error)) tab.proxyFailures++;
    tab.visitId = null;
    c.changed(true);
  });
  listen('did-finish-load', () => {
    c.colors.samplePageColor(tab, view);
    c.translation.detectLanguage(tab, contents);
    if (!failure) return;
    const script = failure;
    failure = null;
    void contents.executeJavaScript(script).catch(() => {});
  });
  listen('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) updateUrl(!isSameVisit(tab.url, url));
    if (isMainFrame) c.colors.samplePageColor(tab, view);
  });
  listen('render-process-gone', () => {
    tab.history = captureHistory(tab);
    setImmediate(() => {
      if (tab.view !== view || c.find(tab.id) !== tab) return;
      c.destroyView(tab);
      c.changed(true);
    });
  });
}
