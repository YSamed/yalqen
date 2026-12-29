import { performance } from 'node:perf_hooks';
import { bench } from '../bench/bench.js';
import {
  BaseWindow,
  Menu,
  WebContentsView,
  nativeTheme,
  screen,
  type Rectangle,
  type TitleBarOverlay,
  type WebContents,
} from 'electron';
import { watchInterfaceBridge } from './interface-bridge.js';
import { getLocale, t } from '../../shared/i18n.js';
import { loadRenderer } from '../app/dev-renderer.js';
import { preloadPath, rendererPath } from '../app/paths.js';
import {
  NEW_TAB_URL,
  IpcChannel,
  PageChannel,
  type AnchorRect,
  type BrowserState,
  type ChromeLayout,
  type DevCommandId,
  type ProfileKind,
  type SidebarMenuKind,
  type TabId,
  type UiAction,
  type WindowMaterial,
} from '../../shared/types.js';
import { BookmarksPanel } from './bookmarks-panel.js';
import type { SpaceView } from '../../shared/workspaces.js';
import type { CommandBar } from '../address-bar/command-bar.js';
import { ExtensionSidePanel } from '../extensions/extension-side-panel.js';
import type { FindBar, FindBarHost } from './find-bar.js';
import { applyGlass, glassAvailable } from './glass.js';
import { HistorySwipe, type HistoryDirection } from './history-swipe.js';
import { NavigationHint } from './navigation-hint.js';
import { tapTrackpad, watchScrollGestures } from './scroll-gesture.js';
import type { TooltipTheme } from '../../shared/tooltip.js';
import { TooltipOverlay } from './tooltip-overlay.js';
import { toggleLinkHints } from '../pages/link-hints.js';
import { LinkPeek, type PeekOwner } from './link-peek.js';
import { createOverlayView } from './overlay-view.js';
import { PageNotice } from './page-notice.js';
import { runWindowAction, type WindowActionContext } from './window-actions.js';
import type { ActionWindow } from '../agent-bridge/action-runner.js';
import { pageFrame } from './page-layout.js';
import type { PersistChange } from '../tabs/persistence.js';
import { printPage, savePdfFile, saveScreenshotFile } from './page-capture.js';
import { saveOfflinePage, openLocalFiles } from './page-files.js';
import { resolveSearchEngine } from '../address-bar/search.js';
import { TabManager, type CloseApproval, type PageReader } from '../tabs/tabs.js';
import { WindowClose } from './close-windows.js';
import { withoutHash } from '../address-bar/url.js';
import type { AgentSession } from '../agent-bridge/agent-session.js';
import type { AgentChat } from '../agent-bridge/agent-chat.js';
import type { ProjectRunner } from '../agent-bridge/project-runner.js';
import type { AgentProject } from '../agent-bridge/agent-project.js';
import type { VisualComparisonManager } from '../agent-bridge/visual-comparison.js';
import type { ResponsiveScanManager } from '../agent-bridge/responsive-scan.js';
import { startupPages } from '../../shared/startup-pages.js';
import type { WebAppInfo } from '../../shared/web-apps.js';
import { accentHex, PRIVATE_ACCENT } from '../../shared/accent.js';
import { IS_MAC } from '../platform.js';
import { FloatingChat } from '../agent-bridge/floating-chat.js';
import { reportProblem } from '../app/problem-report.js';
import { fitWindowToArea } from '../../shared/tab-tear-off.js';
import { hideFullScreenTitlebar } from './fullscreen-titlebar.js';
import type { AppContext, WindowOptions } from './window-context.js';
import { windowTabOptions } from './window-tabs.js';
import { defaultSpace, SpaceMenus } from './space-menus.js';
import { ExtensionActions } from './extension-actions.js';
import { WindowChecks } from './window-checks.js';
import { runDevCommand } from './window-dev-commands.js';
import { WindowAgentProjects } from './window-agent-projects.js';
import { WindowAgentMessages } from './window-agent-messages.js';
import { WindowAgentActions } from './window-agent-actions.js';
import { MenuBarWatch } from './menu-bar-watch.js';
import { WindowCommandBar } from './window-command-bar.js';
import { WindowPageMenus } from './window-page-menus.js';
import { WindowPageTools } from './window-page-tools.js';
import { WindowPreviews } from './window-previews.js';
import { canFollowCursor, TabTearGhost } from './tab-tear-ghost.js';
import { placementOf, restoredPlacement, type WindowPlacement } from './window-placement.js';

// The card toolbar is 41px tall inside a card inset 6px from the top; center the lights on it.
const WINDOW_CONTROLS_INSET = { x: 18, y: 20 };
const TITLEBAR_SYMBOL_COLORS = { light: '#1a1b1e', dark: '#f4f4f7' };
// Same as CHROME_HEIGHT in App.svelte, so the caption buttons fill the toolbar row.
const TITLEBAR_OVERLAY_HEIGHT = 47;
const CASCADE_OFFSET = 24;

// Where a window of this size opens when its tab is dropped at a screen point.
function windowBoundsAt(at: Electron.Point, { width, height }: Electron.Size): Electron.Rectangle {
  const { workArea } = screen.getDisplayNearestPoint(at);
  return { width, height, ...fitWindowToArea(at, { width, height }, workArea) };
}
const REVEAL_FALLBACK_MS = 1000;
const FIRST_PAINT_WAIT_MS = 200;
const FIRST_PAINT_SCRIPT = `new Promise((resolve) => {
  if (performance.getEntriesByType('paint').length > 0) return resolve();
  new PerformanceObserver((_list, observer) => {
    observer.disconnect();
    resolve();
  }).observe({ type: 'paint', buffered: true });
  // A hidden window records no paint until it is shown, but the second frame callback means the first frame is drawn.
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  setTimeout(resolve, ${FIRST_PAINT_WAIT_MS});
})`;

function titleBarOverlayOptions(surfaceTone: 'light' | 'dark' | null = null): TitleBarOverlay {
  const dark = surfaceTone ? surfaceTone === 'dark' : nativeTheme.shouldUseDarkColors;
  return {
    color: 'rgba(0, 0, 0, 0)',
    symbolColor: dark ? TITLEBAR_SYMBOL_COLORS.dark : TITLEBAR_SYMBOL_COLORS.light,
    height: TITLEBAR_OVERLAY_HEIGHT,
  };
}

export type { AppContext, WindowOptions } from './window-context.js';

export class YalqenWindow {
  readonly webApp: WebAppInfo | null;
  // The caption overlay cannot be removed later, so a window decides at creation to draw its own buttons.
  private readonly drawnCaption: boolean;
  private readonly windowClose: WindowClose;
  private readonly menuBar: MenuBarWatch;
  private titleBarSurfaceTone: 'light' | 'dark' | null = null;
  private actionContext: WindowActionContext | null = null;
  readonly window: BaseWindow;
  placement: WindowPlacement;
  readonly tabs: TabManager;
  private readonly tearGhost = new TabTearGhost();
  readonly isPrivate: boolean;
  readonly isDeveloper: boolean;
  private readonly projects: WindowAgentProjects;
  private readonly messages: WindowAgentMessages;
  private agentPanelOpen = false;
  private bookmarksPanelOpen = false;
  private readonly bookmarksPanel = new BookmarksPanel();
  private readonly agentActions: WindowAgentActions;
  private readonly checks = new WindowChecks(this);
  private readonly ui: WebContentsView;
  readonly uiContents: Electron.WebContents;
  readonly floatingChat: FloatingChat;
  private readonly commands: WindowCommandBar;
  private readonly findHost: FindBarHost;
  private pageArea: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
  private sidePanel: ExtensionSidePanel | null = null;
  private readonly extensionActions: ExtensionActions;
  private layout: ChromeLayout = {
    panelWidth: 170,
    panelSlide: 0,
    chromeHeight: 44,
    pageInset: 8,
    pageRadius: 16,
  };
  private glassApplied: boolean;
  /** On macOS also a window in another space or fully covered by others, which isVisible() still calls visible. */
  outOfSight = false;
  private revealed = false;
  private openPopups = 0;
  private revealPending = false;
  private pageFullScreen = false;
  private pushQueued = false;
  private lastPushedState = '';
  private findTarget: { tabId: string; url: string } | null = null;
  private readonly navigationHint: NavigationHint;
  private readonly tooltip: TooltipOverlay;
  private readonly previews: WindowPreviews;
  private readonly pageTools: WindowPageTools;
  private readonly menus: WindowPageMenus;
  private readonly notice: PageNotice;
  private readonly peek: LinkPeek;
  private readonly historySwipe: HistorySwipe;
  private readonly stopScrollGestures: (() => void) | null;

  constructor(
    private readonly app: AppContext,
    options: WindowOptions,
  ) {
    this.glassApplied = glassAvailable;
    this.isDeveloper = options.developer ?? false;
    this.isPrivate = this.isDeveloper || (options.isPrivate ?? false);
    this.webApp = this.isPrivate ? null : (options.webApp ?? null);
    this.drawnCaption = !IS_MAC && !this.webApp && app.settings.get().addressInSidebar;
    this.ui = new WebContentsView({
      webPreferences: {
        preload: preloadPath('preload'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    this.uiContents = this.ui.webContents;
    if (this.glassApplied) this.ui.setBackgroundColor('#00000000');
    this.uiContents.on('will-navigate', (event) => event.preventDefault());
    this.uiContents.on('render-process-gone', () => this.tearGhost.hide());
    this.uiContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    watchInterfaceBridge(this.uiContents, { onStuck: () => app.onInterfaceStuck(this) });
    this.uiContents.on('before-input-event', (event, input) => {
      if (!this.isPrivate && app.extensionBridge.shortcut(input, this.tabs.activeContents())) event.preventDefault();
    });
    void loadRenderer(this.uiContents, rendererPath('index.html'), { lang: getLocale() });

    const from = options.from?.window.getBounds();
    const restored = restoredPlacement(
      options.saved?.placement,
      screen.getAllDisplays().map((display) => display.workArea),
      (bounds) => screen.getDisplayMatching(bounds).workArea,
    );
    const size = {
      width: restored?.width ?? from?.width ?? 1280,
      height: restored?.height ?? from?.height ?? 820,
    };
    this.window = new BaseWindow({
      ...size,
      ...(options.at
        ? windowBoundsAt(options.at, size)
        : restored
          ? { x: restored.x, y: restored.y }
          : from
            ? { x: from.x + CASCADE_OFFSET, y: from.y + CASCADE_OFFSET }
            : {}),
      minWidth: 640,
      minHeight: 400,
      icon: app.icon,
      titleBarStyle: IS_MAC ? 'hiddenInset' : 'hidden',
      ...(!IS_MAC && !this.drawnCaption ? { titleBarOverlay: titleBarOverlayOptions() } : {}),
      ...(this.glassApplied ? { vibrancy: 'hud' as const } : {}),
      visualEffectState: 'active',
      show: false,
    });
    this.placement = restored ?? this.window.getBounds();
    this.messages = new WindowAgentMessages(this, () => {
      if (this.agentPanelOpen) this.pushState();
      else this.toggleAgentPanel();
    });
    this.projects = new WindowAgentProjects(this, app, {
      panelContents: () => this.agentPanelContents(),
      forgetMessages: (id) => this.messages.forgetProject(id),
      visualComparisons: this.checks.visualComparisons,
      responsiveScans: this.checks.responsiveScans,
    });
    this.projects.initialize();
    this.window.contentView.addChildView(this.ui);
    this.floatingChat = new FloatingChat(this.window);

    this.commands = new WindowCommandBar(this, app, () => this.material());

    this.findHost = {
      window: this.window,
      area: () => this.pageArea,
      tint: () => this.menuTint(),
      onFind: (text, forward, next) => this.tabs.findInPage(text, forward, next),
      onClose: () => {
        if (this.findTarget) this.tabs.stopFind(this.findTarget.tabId);
        this.findTarget = null;
        if (!this.tabs.focusActive()) this.uiContents.focus();
      },
    };

    this.tabs = new TabManager(
      windowTabOptions(this, app, {
        onPagePress: () => {
          if (this.bookmarksPanelVisible && !this.uiContents.isDestroyed()) this.uiContents.send(IpcChannel.pagePress);
        },
        spaceIds: () => this.spaces().map((space) => space.id),
        onChange: (persist) => this.onTabsChanged(persist),
        onCleaning: (ids) => {
          if (!this.uiContents.isDestroyed()) this.uiContents.send(IpcChannel.tabsCleaned, ids);
        },
        onPageSwipe: (distance) => this.historySwipe.fromPage(distance),
        onNewTabSearch: (query, engine) => {
          if (query.trim() === '') this.openAddress();
          else this.commands.openInput(query, engine ? resolveSearchEngine(engine, null) : null);
        },
        onHtmlFullScreenChange: () => this.syncPageFullScreen(),
        onContextMenu: (contents, params) => this.menus.showContextMenu(contents, params),
        onPeek: (url, isPrivate, developer) => this.peek.open(url, isPrivate, this.peekOwner(), developer),
      }),
    );

    this.sidePanel = new ExtensionSidePanel({
      window: this.window,
      session: app.daily,
      onOpenUrl: (url) => this.tabs.open(url, { isPrivate: false }),
      onResize: () => {
        if (this.window.isDestroyed()) return;
        const { width, height } = this.window.getContentBounds();
        this.placePage(width, height);
        this.pushState();
      },
    });
    this.extensionActions = new ExtensionActions(this, app, () => this.commands.anchor);

    this.peek = new LinkPeek({
      window: this.window,
      page: rendererPath('peek.html'),
      area: () => this.pageArea,
      colors: (isPrivate) =>
        isPrivate && app.settings.get().tabModes
          ? { accent: PRIVATE_ACCENT, tint: null }
          : { accent: this.accent(), tint: this.menuTint() },
      createOverlay: () => createOverlayView(preloadPath('peek-preload')),
      createPageView: (isPrivate, developer) => this.tabs.createPageView(isPrivate, developer),
      upgradeHttp: (url) => app.httpsOnly.upgrade(url),
      cursor: () => {
        const { x, y } = screen.getCursorScreenPoint();
        const content = this.window.getContentBounds();
        return { x: x - content.x, y: y - content.y };
      },
      canSplit: () => this.tabs.canSplitActive,
      onPromote: (page, split) => {
        const opener = this.tabs.activeTabId;
        const id = this.tabs.adoptView(page.view, page);
        if (split && opener) this.tabs.splitInto(id, opener);
        return (details) => this.tabs.answerWindowOpen(id, details);
      },
      onClosed: () => {
        if (this.window.isDestroyed()) return;
        if (!this.tabs.focusActive()) this.uiContents.focus();
      },
    });
    this.navigationHint = new NavigationHint({
      window: this.window,
      area: () => this.pageArea,
      accent: () => this.accent(),
    });
    this.stopScrollGestures = watchScrollGestures((phase, x, y) => {
      if (phase === 'begin') {
        this.historySwipe.begin();
        this.tabs.activeContents()?.send(PageChannel.swipeStart);
        if (this.isFocused() && (this.canSwipeTo('back') || this.canSwipeTo('forward'))) this.navigationHint.warm();
      }
      if (phase === 'begin' || phase === 'move') this.historySwipe.move(x, y);
      else if (phase === 'end') this.historySwipe.end();
      else this.historySwipe.cancel();
    });
    let armed = false;
    this.historySwipe = new HistorySwipe(
      {
        canGo: (direction) => this.canSwipeTo(direction),
        show: (direction, progress, nowArmed) => {
          if (nowArmed && !armed) tapTrackpad();
          armed = nowArmed;
          this.navigationHint.follow(direction, progress, nowArmed);
        },
        finish: (direction, navigate) => {
          armed = false;
          this.navigationHint.finish(direction, navigate && this.moveInHistory(direction));
        },
      },
      this.stopScrollGestures !== null,
    );
    this.tooltip = new TooltipOverlay(this.window);
    this.pageTools = new WindowPageTools(this, app.settings, this.messages);
    this.previews = new WindowPreviews(this, app, this.pageTools);
    this.menus = new WindowPageMenus(this, app, {
      popup: (template) => this.popup(template),
      peekLink: (url, isPrivate, developer) => this.peek.open(url, isPrivate, this.peekOwner(), developer),
      copyAddress: (format, page) => this.pageTools.copyAddress(format, page),
    });
    this.notice = new PageNotice({ window: this.window, area: () => this.pageArea });
    this.agentActions = new WindowAgentActions(this, app.sitePrompts);
    this.window.on('focus', () => {
      this.tabs.focusPendingSearch();
      app.onWindowFocus(this);
    });
    if (IS_MAC) {
      this.window.on('swipe', (_event, direction) => {
        const target = direction === 'right' ? 'back' : direction === 'left' ? 'forward' : null;
        if (target && this.canSwipeTo(target) && !this.historySwipe.justNavigated) this.goInHistory(target);
      });
    }
    let fullScreen = this.window.isFullScreen();
    hideFullScreenTitlebar();
    this.menuBar = new MenuBarWatch(this.window, () => this.applyLayout());
    this.menuBar.rememberHeight();
    const syncFullScreen = () => {
      this.menuBar.rememberHeight();
      this.menuBar.watch();
      this.applyLayout();
      if (this.window.isFullScreen() === fullScreen) return;
      fullScreen = !fullScreen;
      this.pushState();
    };
    this.window.on('resize', syncFullScreen);
    this.uiContents.on('input-event', (_event, input) => {
      if (input.type === 'mouseDown') this.peek.close();
    });
    this.window.on('hide', () => (this.outOfSight = true));
    this.window.on('show', () => (this.outOfSight = false));
    this.window.on('blur', () => {
      this.tooltip.hide();
      this.previews.overlay.hide();
    });
    this.window.on('resize', () => {
      this.tooltip.hide();
      this.previews.overlay.hide();
    });
    this.window.on('enter-full-screen', syncFullScreen);
    this.window.on('leave-full-screen', syncFullScreen);
    this.window.on('minimize', () => this.menuBar.watch());
    this.window.on('maximize', () => {
      this.pushState();
      // The first time a window is maximized, Windows makes its content 2 px taller right after the last resize event,
      // which left a white line under the page.
      setImmediate(() => {
        if (!this.window.isDestroyed()) this.applyLayout();
      });
    });
    this.window.on('unmaximize', () => this.pushState());
    this.window.on('move', this.rememberPlacement);
    this.window.on('resize', this.rememberPlacement);
    this.window.on('restore', () => this.menuBar.watch());
    this.window.on('closed', () => {
      this.menuBar.stop();
      this.tearGhost.destroy();
    });
    this.applyLayout();
    setTimeout(this.reveal, REVEAL_FALLBACK_MS);

    const syncTheme = () => {
      this.applyTitleBarTheme();
      this.tabs.refreshPageColors();
      this.pushState();
    };
    nativeTheme.on('updated', syncTheme);
    this.uiContents.once('did-finish-load', () => {
      this.glassApplied = this.glassApplied && applyGlass(this.window);
      this.pushState();
    });

    this.windowClose = new WindowClose(this.window, this.tabs);
    this.window.on('close', (event) => {
      if (!this.windowClose.handle(event)) return;
      app.onWindowClosing(this);
      nativeTheme.off('updated', syncTheme);
      this.commands.cancelPreconnect();
      this.projects.dispose();
      this.checks.dispose();
      const hadPrivate = this.tabs.hasPrivateTabs;
      const hadDeveloper = this.tabs.hasDeveloperTabs;
      this.sidePanel?.close();
      this.peek.close();
      this.tabs.destroyAll();
      this.commandBar.release(this.window);
      this.floatingChat.destroy();
      this.findBar.release(this.window);
      this.stopScrollGestures?.();
      this.historySwipe.cancel();
      this.navigationHint.destroy();
      this.tooltip.destroy();
      this.previews.overlay.destroy();
      this.notice.destroy();
      this.agentActions.destroy();
      app.extensionPopup.close(this.window);
      if (!this.uiContents.isDestroyed()) this.uiContents.close();
      app.onWindowClosed(this);
      if (hadPrivate) app.onPrivateTabsClosed();
      if (hadDeveloper) app.onDeveloperTabsClosed();
    });

    this.updateProfileName();
    if (options.tab) this.tabs.adopt(options.tab);
    else if (options.saved && options.saved.tabs.length > 0)
      this.tabs.restore(options.saved, options.url, options.space);
    else this.tabs.open(options.url, { space: options.space });

    app.onWindowFocus(this);
  }

  private onTabsChanged(persist: PersistChange): void {
    const { app } = this;
    // A closing tab can still report audio or title changes after its window is gone.
    if (this.window.isDestroyed()) return;
    this.projects.syncAgentProjectWithTab();
    this.syncExtensionSidePanel();
    app.extensionBridge.tabsChanged(this.window.id, this.tabs.activeContents());
    this.syncPageFullScreen();
    const target = this.findTarget;
    if (target && (target.tabId !== this.tabs.activeTabId || target.url !== withoutHash(this.tabs.activeUrl))) {
      this.endFind();
    }
    this.peek.closeUnless(this.peekOwner());
    app.whatsNew.keepOnTop(this.window);
    this.floatingChat.keepOnTop();
    this.peek.keepOnTop();
    this.findBar.keepOnTop(this.window);
    this.commandBar.keepOnTop(this.window);
    app.importScreen.keepOnTop(this.window);
    app.confirmDialog.keepOnTop(this.window);
    this.pageTools.keepOnTop();
    app.sitePrompts.keepOnTop(this.window);
    app.autofillPicker.keepOnTop(this.window);
    this.pushState();
    app.onWindowChange(persist, this);
  }

  private get commandBar(): CommandBar {
    return this.app.commandBar;
  }

  private get findBar(): FindBar {
    return this.app.findBar;
  }

  private canSwipeTo(direction: HistoryDirection): boolean {
    if (!this.app.settings.get().pageSwipe) return false;
    const tab = this.tabs.snapshotFor();
    return direction === 'back' ? !!tab?.canGoBack : !!tab?.canGoForward;
  }

  private moveInHistory(direction: HistoryDirection): boolean {
    return direction === 'back' ? this.tabs.goBack() : this.tabs.goForward();
  }

  private goInHistory(direction: HistoryDirection): void {
    if (this.moveInHistory(direction)) this.navigationHint.show(direction);
  }

  isFocused(): boolean {
    return !this.window.isDestroyed() && this.window.isFocused();
  }

  get pageBounds(): Rectangle {
    return this.pageArea;
  }

  get profile(): ProfileKind {
    return this.isDeveloper ? 'developer' : this.isPrivate ? 'private' : 'personal';
  }

  focus(): void {
    if (this.revealed && !this.window.isDestroyed()) this.window.focus();
  }

  readonly pushState = (): void => {
    if (this.pushQueued) return;
    this.pushQueued = true;
    setImmediate(() => {
      this.pushQueued = false;
      if (this.window.isDestroyed() || this.uiContents.isDestroyed()) return;
      this.placeFloatingChat();
      const started = performance.now();
      const serialized = JSON.stringify(this.state());
      bench?.countWrite('state', serialized.length, performance.now() - started);
      if (serialized === this.lastPushedState) return;
      this.lastPushedState = serialized;
      this.uiContents.send(IpcChannel.state, serialized);
      this.floatingChat.contents?.send(IpcChannel.state, serialized);
    });
  };

  updateProfileName(): void {
    this.window.setTitle(
      `${this.webApp ? `${this.webApp.name} · ${new URL(this.webApp.startUrl).host}` : this.isDeveloper ? t('window.titleDeveloper') : this.isPrivate ? t('window.titlePrivate') : 'Yalqen'} · ${this.app.persistentProfiles.currentName()}`,
    );
  }

  state(): BrowserState {
    const tabState = this.tabs.state();
    this.projects.retainTabs();
    return {
      ...tabState,
      spaces: this.isPrivate || this.webApp ? [] : [defaultSpace(), ...this.spaces()],
      developer: this.isDeveloper,
      pageFullScreen: this.isPageFullScreen(),
      windowFullScreen: this.window.isFullScreen(),
      windowMaximized: this.window.isMaximized(),
      windowMenu: !IS_MAC,
      panelCollapsed: this.app.settings.get().panelCollapsed,
      addressInSidebar: (IS_MAC || this.drawnCaption) && this.app.settings.get().addressInSidebar,
      sidebarHoverOpen: this.app.settings.get().sidebarHoverOpen && this.app.settings.get().panelOpensOnHover,
      pinnedExtensions: this.extensionActions.pinnedExtensionViews(),
      dimUnloadedTabs: this.app.settings.get().dimUnloadedTabs,
      drawnCaption: this.drawnCaption,
      tabModes: this.app.settings.get().tabModes,
      bookmarksPanel: this.bookmarksPanelVisible
        ? this.bookmarksPanel.view(this.app.library(this.tabs.activeSpaceId))
        : null,
      modeSwitch: this.tabs.canSwitchMode,
      favorites: this.webApp ? [] : this.app.favorites.list(),
      liveFolders: this.webApp || this.isPrivate ? [] : this.app.liveFolders.view(),
      sidebarVisible: !this.webApp,
      media: !this.webApp && this.app.settings.get().sidebarWidgets.includes('media') ? this.tabs.mediaState() : null,
      pet: !this.webApp && this.app.settings.get().sidebarWidgets.includes('pet'),
      sidebarFooterItems: this.app.settings.get().sidebarFooterItems,
      material: this.material(),
      frameTheme: this.app.settings.get().frameTheme,
      accent: this.accent(),
      defaultZoom: this.app.settings.get().defaultZoom,
      downloads: this.app.downloads.summary(this.app.spaceProfile(this.tabs.activeSpaceId)),
      profile: this.profile,
      agentPanelOpen: this.agentPanelOpen,
      sidePanelWidth: this.sidePanel?.reserved ?? 0,
      agentFloating: this.app.settings.get().agentFloating,
      ...this.projects.state(),
      agentElements: this.messages.pickedElements,
      agentTerminal: this.app.settings.get().agentTerminal,
    };
  }

  openAgentPanel(): void {
    if (!this.agentPanelOpen) this.toggleAgentPanel();
  }

  private get bookmarksPanelVisible(): boolean {
    return this.bookmarksPanelOpen && this.app.settings.get().bookmarksPanel && !this.webApp;
  }

  toggleBookmarksPanel(): void {
    if (this.webApp) return;
    this.bookmarksPanelOpen = !this.bookmarksPanelVisible;
    if (this.bookmarksPanelOpen && this.agentPanelOpen) this.agentPanelOpen = false;
    this.pushState();
  }

  dismissPeek(): boolean {
    if (!this.peek.isOpen) return false;
    this.peek.dismiss();
    return true;
  }

  closeActiveTab(): void {
    if (this.dismissPeek()) return;
    if (this.tabs.count === 1) this.close();
    else if (this.tabs.selectedTabIds.length > 1) void this.tabs.closeSelected();
    else if (this.tabs.activeTabId) this.tabs.close(this.tabs.activeTabId);
  }

  showLinkHints(): void {
    const peeked = this.peek.contents;
    const contents = peeked ?? this.tabs.activeContents();
    if (!contents) return;
    toggleLinkHints(contents, {
      deviceScale: peeked ? 1 : this.tabs.state().device?.scale,
      onEmpty: () => this.notice.show([t('linkHints.none')]),
    });
  }

  promotePeek(): boolean {
    if (!this.peek.isOpen) return false;
    this.peek.promote();
    return true;
  }

  reloadPeek(): boolean {
    if (!this.peek.isOpen) return false;
    this.peek.reload();
    return true;
  }

  toggleFullScreen(): void {
    this.window.setFullScreen(!this.window.isFullScreen());
  }

  // The agent panel lives in the window UI, or in its own view while it floats over the page.
  private agentPanelContents(): Electron.WebContents | null {
    if (this.floatingChat.contents) return this.floatingChat.contents;
    return this.uiContents.isDestroyed() ? null : this.uiContents;
  }

  ownsAgentPanel(contents: Electron.WebContents): boolean {
    return contents === this.uiContents || this.floatingChat.owns(contents);
  }

  private placeFloatingChat(): void {
    if (this.window.isDestroyed()) return;
    const floating = this.agentPanelOpen && this.app.settings.get().agentFloating && !this.isPageFullScreen();
    if (floating) this.floatingChat.show(this.pageArea);
    else if (this.app.settings.get().agentFloating) this.floatingChat.hide();
    else this.floatingChat.destroy();
  }

  toggleAgentPanel(): void {
    if (!this.isDeveloper) return;
    this.agentPanelOpen = !this.agentPanelOpen;
    if (this.agentPanelOpen) {
      this.bookmarksPanelOpen = false;
      this.projects.bindActiveTab();
      this.placeFloatingChat();
      this.agentPanelContents()?.focus();
      this.projects.refreshProviders();
    } else this.tabs.focusActive();
    this.pushState();
  }

  selectAgentDirectory(): Promise<ReturnType<AgentSession['state']>> {
    return this.projects.selectAgentDirectory();
  }

  startAgentSession(size: unknown): Promise<ReturnType<AgentSession['state']>> {
    return this.projects.startAgentSession(size);
  }

  removeAgentElement(id: unknown): void {
    this.messages.removeAgentElement(id);
  }

  highlightAgentElement(id: unknown): Promise<boolean> {
    return typeof id === 'string' ? this.tabs.highlightSelection(id) : Promise.resolve(false);
  }

  startProjectRun(): boolean {
    return this.projects.startProjectRun();
  }

  projectById(id: string): AgentProject | undefined {
    return this.projects.projectById(id);
  }

  get agentProject(): AgentProject {
    return this.projects.agentProject;
  }

  get agentSession(): AgentSession {
    return this.agentProject.session;
  }

  get projectRunner(): ProjectRunner {
    return this.agentProject.runner;
  }

  get agentChat(): AgentChat {
    return this.agentProject.chat;
  }

  projectIncludes(project: AgentProject, url: string): boolean {
    return this.projects.projectIncludes(project, url);
  }

  newAgentChat(): void {
    this.projects.newAgentChat();
  }

  continueAgentChatInProject(id: unknown): Promise<boolean> {
    return this.projects.continueAgentChatInProject(id);
  }

  showBackgroundAgentChat(id: unknown): boolean {
    return this.projects.showBackgroundAgentChat(id);
  }

  openBackgroundAgentChatInTab(id: unknown): boolean {
    return this.projects.openBackgroundAgentChatInTab(id);
  }

  dismissBackgroundAgentChat(id: unknown): boolean {
    return this.projects.dismissBackgroundAgentChat(id);
  }

  selectAgentProvider(provider: unknown): boolean {
    return this.projects.selectAgentProvider(provider);
  }

  searchAgentFiles(query: unknown): Promise<string[]> {
    return this.projects.searchAgentFiles(query);
  }

  openAgentFile(file: unknown): Promise<boolean> {
    return this.projects.openAgentFile(file);
  }

  signInAgent(): Promise<boolean> {
    return this.agentActions.signInAgent();
  }

  signOutAgent(): Promise<boolean> {
    return this.agentActions.signOutAgent();
  }

  fixAgentEpisode(tabId: unknown): Promise<boolean> {
    return this.agentActions.fixAgentEpisode(tabId);
  }

  getVisualComparison(): ReturnType<VisualComparisonManager['preview']> {
    return this.checks.getVisualComparison();
  }

  captureVisualComparison(stage: unknown, tabId: unknown): ReturnType<VisualComparisonManager['capture']> {
    return this.checks.captureVisualComparison(stage, tabId);
  }

  clearVisualComparison(): void {
    this.checks.clearVisualComparison();
  }

  getVisualComparisonReview(): ReturnType<VisualComparisonManager['review']> {
    return this.checks.getVisualComparisonReview();
  }

  getResponsiveScan(): ReturnType<ResponsiveScanManager['preview']> {
    return this.checks.getResponsiveScan();
  }

  runResponsiveScan(tabId: unknown): ReturnType<ResponsiveScanManager['run']> {
    return this.checks.runResponsiveScan(tabId);
  }

  cancelResponsiveScan(): Promise<void> {
    return this.checks.cancelResponsiveScan();
  }

  clearResponsiveScan(): Promise<void> {
    return this.checks.clearResponsiveScan();
  }

  getResponsiveScanReview(): ReturnType<ResponsiveScanManager['review']> {
    return this.checks.getResponsiveScanReview();
  }

  sendAgentChat(id: unknown, text: unknown, tabIds: unknown, images?: unknown): Promise<boolean> {
    return this.messages.sendAgentChat(id, text, tabIds, images);
  }

  setLayout(layout: ChromeLayout): void {
    const changed = (Object.keys(layout) as (keyof ChromeLayout)[]).filter((key) => layout[key] !== this.layout[key]);
    if (changed.length > 0) {
      this.layout = layout;
      if (changed.length === 1 && changed[0] === 'panelSlide') {
        const { width, height } = this.window.getContentBounds();
        this.placePage(width, height);
      } else {
        this.applyLayout();
      }
    }
    this.revealWhenPainted();
  }

  private revealWhenPainted(): void {
    if (this.revealPending || this.revealed) return;
    this.revealPending = true;
    this.uiContents.setBackgroundThrottling(false);
    void this.uiContents.executeJavaScript(FIRST_PAINT_SCRIPT).then(this.reveal, this.reveal);
  }

  private reveal = (): void => {
    if (this.revealed || this.window.isDestroyed()) return;
    this.revealed = true;
    if (this.placement.maximized) this.window.maximize();
    this.window.show();
    if (!this.uiContents.isDestroyed()) this.uiContents.setBackgroundThrottling(true);
  };

  private rememberPlacement = (): void => {
    // A window saved as maximized only becomes maximized when it is shown.
    if (!this.revealed) return;
    const placement = placementOf(this.window);
    if (!placement) return;
    this.placement = placement;
    if (!this.isPrivate) this.app.onWindowPlaced();
  };

  openAddress(): void {
    this.commands.openAddress();
  }

  menuTint(): string | null {
    const space = this.spaces().find(({ id }) => id === this.tabs.activeSpaceId);
    return (space?.theme ?? this.app.settings.get().frameTheme).colors[0] ?? null;
  }

  openSidebarMenu(kind: SidebarMenuKind, anchor: AnchorRect, footer: AnchorRect | null = null): Promise<void> {
    return this.commands.openSidebarMenu(kind, anchor, footer);
  }

  runDevCommand(id: DevCommandId): void {
    runDevCommand(id, this, this.app, this.pageTools);
  }

  openFind(forward?: boolean): void {
    if (this.isPageFullScreen() || !this.tabs.activeTabId) return;
    this.commandBar.close(this.window);
    this.findTarget = { tabId: this.tabs.activeTabId, url: withoutHash(this.tabs.activeUrl) };
    if (forward === undefined) this.findBar.open(this.findHost);
    else this.findBar.findNext(this.findHost, forward);
  }

  goHome(): void {
    const { startupBehavior, startupUrls } = this.app.settings.get();
    this.tabs.navigate(startupPages(startupBehavior, startupUrls, false)[0] ?? NEW_TAB_URL);
  }

  print(contents = this.tabs.activeContents()): void {
    printPage(contents);
  }

  savePageAsPdf(): Promise<void> {
    return savePdfFile(this.window, this.tabs.activeContents());
  }

  savePageOffline(): Promise<void> {
    return saveOfflinePage(this.window, this.tabs.activeContents());
  }

  openLocalFiles(): Promise<void> {
    return openLocalFiles(this.window, (url) => this.tabs.open(url));
  }

  saveScreenshot(fullPage: boolean): Promise<void> {
    return saveScreenshotFile(this.window, this.tabs, fullPage);
  }

  agentActionWindow(): ActionWindow {
    return this.agentActions.agentActionWindow();
  }

  reportProblem(): void {
    void reportProblem(this, this.app, this.pageTools);
  }

  showNotice(lines: string[]): void {
    this.notice.show(lines);
  }

  pickOnPage<T>(read: PageReader<T>): Promise<{ url: string; value: T } | null> {
    return this.pageTools.pickOnPage(read);
  }

  moveActiveTabToNewWindow(): void {
    const id = this.tabs.activeTabId;
    if (id) this.moveTabToNewWindow(id);
  }

  // A tab dropped on another window opens there. Returns whether there was a window at that point.
  private moveTabToWindowAt(id: TabId, at: { x: number; y: number }): boolean {
    // The page measures the screen in its own display's scale, which is wrong on a display with another one.
    const target = this.app.windowAt(canFollowCursor() ? screen.getCursorScreenPoint() : at, this);
    if (!target) return false;
    const takesTabs =
      target.isPrivate === this.isPrivate && target.isDeveloper === this.isDeveloper && !target.webApp && !this.webApp;
    const tab = takesTabs ? this.tabs.detach(id) : null;
    this.tearGhost.hide();
    if (!tab) return true;
    tab.group = null;
    target.tabs.adopt(tab);
    target.focus();
    return true;
  }

  // `at` is a screen point (a tab dragged out of the window); the new window opens with its top left there.
  moveTabToNewWindow(id: TabId, at?: { x: number; y: number }): void {
    if (at && this.moveTabToWindowAt(id, at)) return;
    // Dropped while the tab's picture follows the cursor, the window opens right where the picture is.
    at = (at && this.tearGhost.origin()) ?? at;
    const tab = this.tabs.detach(id);
    if (!tab) return this.tearGhost.hide();
    if (at) this.tearGhost.land(windowBoundsAt(at, this.window.getBounds()));
    const { window } = this.app.openWindow({
      tab,
      isPrivate: this.isPrivate,
      developer: this.isDeveloper,
      from: this,
      at,
    });
    this.tearGhost.uncover(window);
  }

  // `row` and `grab` are where the tab was lifted from in the interface and where in it the pointer holds it.
  carryTab(id: TabId, row: AnchorRect, grab: { x: number; y: number }, theme: TooltipTheme): void {
    const picture = canFollowCursor() ? this.tabs.pictureOf(id) : null;
    if (picture) this.tearGhost.carry({ ...picture, id, row: this.onScreen(row), grab, theme });
  }

  settleTab(to: AnchorRect | null, opens = false): void {
    this.tearGhost.settle(to && this.onScreen(to), opens);
  }

  previewTearOff(id: TabId | null): void {
    // The new window opens with this one's outer size.
    const tears = id !== null && this.tabs.tabIds.has(id) && this.tabs.tabIds.size > 1;
    const taken = () => this.app.windowAt(screen.getCursorScreenPoint(), this) !== null;
    this.tearGhost.picture(tears ? this.window.getBounds() : null, taken);
  }

  private onScreen(rect: AnchorRect): AnchorRect {
    const { x, y } = this.window.getContentBounds();
    return { ...rect, x: rect.x + x, y: rect.y + y };
  }

  close(): void {
    if (!this.window.isDestroyed()) this.window.close();
  }

  setCloseApproval(approval: CloseApproval | null): void {
    this.windowClose.setApproval(approval);
  }

  handleAction(action: UiAction): void {
    if (this.webApp && ['new-tab', 'open-settings', 'open-history'].includes(action.type)) {
      this.app.openWindow({ from: this }).handleAction(action);
      return;
    }
    this.actionContext ??= this.createActionContext();
    runWindowAction(this.actionContext, action);
  }

  private createActionContext(): WindowActionContext {
    const spaces = new SpaceMenus(
      this,
      this.app,
      () => this.spaces(),
      this.notice,
      (template) => this.popup(template),
    );
    return {
      owner: this,
      app: this.app,
      tabs: this.tabs,
      notice: this.notice,
      tooltip: this.tooltip,
      preview: this.previews.overlay,
      popup: (template) => this.popup(template),
      createSpace: () => spaces.createSpace(),
      spaceFiles: () => spaces.spaceFiles(),
      openSpaceMenu: (id) => spaces.openSpaceMenu(id),
      openSidebarContextMenu: () => spaces.openSidebarContextMenu(),
      openFolderMenu: (name) => spaces.openFolderMenu(name),
      addLiveFolder: (kind, input) => spaces.addLiveFolder(kind, input),
      openLiveFolderMenu: (id) => spaces.openLiveFolderMenu(id),
      showPreview: (value) => this.previews.showPreview(value),
      openTabMenu: (id) => this.menus.openTabMenu(id),
      toggleFavorite: (url) => this.menus.toggleFavorite(url),
      openInput: (input) => this.commands.openInput(input),
      goInHistory: (direction) => this.goInHistory(direction),
      openSiteInfo: (anchor) => this.menus.openSiteInfo(anchor),
      openExtensionsMenu: (anchor) => this.extensionActions.openExtensionsMenu(anchor),
      runPinnedExtension: (id, anchor) => this.extensionActions.runPinnedExtension(id, anchor),
      openPinnedExtensionsMenu: (anchor) => this.extensionActions.openPinnedExtensionsMenu(anchor),
      openExtensionPinsMenu: (anchor) => this.extensionActions.openExtensionPinsMenu(anchor),
      openPinnedExtensionMenu: (id, anchor) => this.extensionActions.openPinnedExtensionMenu(id, anchor),
      announceOrganize: (motion) => {
        if (!this.uiContents.isDestroyed()) this.uiContents.send(IpcChannel.tabsOrganized, motion);
      },
      setTitleBarTone: (tone) => {
        this.titleBarSurfaceTone = tone;
        this.applyTitleBarTheme();
      },
    };
  }

  get sidePanelExtension(): string | null {
    return this.sidePanel?.extensionId ?? null;
  }

  ownsExtensionSidePanel(contents: WebContents): boolean {
    return this.sidePanel?.owns(contents) ?? false;
  }

  openExtensionSidePanel(extensionId: string, url: string): WebContents | null {
    return this.isPrivate || !this.sidePanel ? null : this.sidePanel.open(extensionId, url);
  }

  closeExtensionSidePanel(extensionId: string): void {
    if (this.sidePanel?.extensionId === extensionId) this.sidePanel.close();
  }

  syncExtensionSidePanel(): void {
    const panel = this.sidePanel;
    const extensionId = panel?.extensionId;
    if (!panel || !extensionId) return;
    const tab = this.tabs.activeContents();
    const url = this.app.extensionBridge.sidePanelUrl(extensionId, tab);
    if (url) panel.open(extensionId, url);
    else panel.hide();
    this.app.extensionBridge.sidePanelTabSwitched(extensionId, this.window.id, tab, url);
  }

  openExtensionAction(extensionId: string): void {
    this.extensionActions.openExtensionAction(extensionId);
  }

  openExtensionActionPopup(url: string): void {
    this.extensionActions.openExtensionActionPopup(url);
  }

  private spaces(): SpaceView[] {
    return this.isPrivate || this.webApp ? [] : this.app.workspaces.spaces();
  }

  accent(spaceId = this.tabs.activeSpaceId): string {
    const space = this.spaces().find(({ id }) => id === spaceId);
    return space?.theme?.colors[0] ?? accentHex(this.app.settings.get().accentColor);
  }

  spacesChanged(): void {
    this.tabs.syncSpaces();
    this.tabs.syncNewTabMarkColors();
  }

  private popup(template: Electron.MenuItemConstructorOptions[]): void {
    this.openPopups++;
    Menu.buildFromTemplate(template).popup({ window: this.window, callback: () => this.openPopups-- });
  }

  // A sidebar opened by hover stays out while one of its menus is open, even with the pointer over the page.
  holdsSidebarPeek(): boolean {
    return this.openPopups > 0 || this.tearGhost.carrying || this.commandBar.isOpenIn(this.window);
  }

  private material(): WindowMaterial {
    return this.glassApplied && !this.window.isFullScreen() && !nativeTheme.prefersReducedTransparency
      ? 'glass'
      : 'opaque';
  }

  isPageFullScreen(): boolean {
    return this.tabs.activePageFullScreen;
  }

  private peekOwner(): PeekOwner {
    return { tabId: this.tabs.activeTabId, url: withoutHash(this.tabs.activeUrl) };
  }

  private endFind(): void {
    if (this.findTarget) this.tabs.stopFind(this.findTarget.tabId);
    this.findTarget = null;
    this.findBar.close(this.window);
  }

  private syncPageFullScreen(): void {
    if (this.pageFullScreen === this.isPageFullScreen()) return;
    this.pageFullScreen = !this.pageFullScreen;
    if (this.pageFullScreen) {
      this.commandBar.close(this.window);
      this.peek.close();
      this.endFind();
    }
    this.applyLayout();
    this.pushState();
  }

  private showWindowControls(): void {
    if (process.platform !== 'darwin') return;
    const fullScreen = this.window.isFullScreen();
    // In full screen the renderer draws the buttons beside the toolbar, so native ones would double up.
    this.window.setWindowButtonVisibility(!fullScreen);
    if (fullScreen) return;
    this.window.setWindowButtonPosition(WINDOW_CONTROLS_INSET);
  }

  private applyTitleBarTheme(): void {
    if (IS_MAC || this.drawnCaption || this.window.isDestroyed()) return;
    this.window.setTitleBarOverlay(titleBarOverlayOptions(this.titleBarSurfaceTone));
  }

  private applyLayout(): void {
    const { width, height } = this.window.getContentBounds();
    // A revealed menu bar slides the whole chrome down without resizing it, so nothing reflows per frame.
    this.ui.setBounds({ x: 0, y: this.menuBar.inset, width, height });
    this.commandBar.fitWindow(this.window);
    this.tabs.setPageRadius(this.placePage(width, height));
    this.showWindowControls();
  }

  private placePage(width: number, height: number): number {
    const fullScreen = this.isPageFullScreen();
    const reserved = fullScreen ? 0 : (this.sidePanel?.reserved ?? 0);
    const layout = reserved
      ? { ...this.layout, agentPanelWidth: (this.layout.agentPanelWidth ?? 0) + reserved }
      : this.layout;
    const { radius, ...frame } = pageFrame(
      width,
      height,
      layout,
      fullScreen,
      (layout.reflow ?? false) || this.tabs.showsOnlyNewTab,
    );
    const bounds = { ...frame, y: frame.y + this.menuBar.inset };
    this.tabs.setPageLayout(bounds);
    this.sidePanel?.place(reserved ? bounds : null);
    this.pageArea = bounds;
    this.commandBar.updateArea(this.window, bounds);
    this.app.importScreen.updateArea(this.window);
    this.app.whatsNew.relayout(this.window);
    this.placeFloatingChat();
    this.findBar.relayout(this.window);
    this.peek.relayout();
    this.agentActions.layout();
    return radius;
  }
}
