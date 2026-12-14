import { randomUUID } from 'node:crypto';
import {
  WebContentsView,
  type BaseWindow,
  type ContextMenuParams,
  type Rectangle,
  type Session,
  type WebContents,
  type WebPreferences,
} from 'electron';
import {
  BOOKMARKS_URL,
  DOWNLOADS_URL,
  HISTORY_URL,
  ARCHIVE_URL,
  NEW_TAB_URL,
  PageChannel,
  type BrowserState,
  type CommandPage,
  type DeviceId,
  type FindResult,
  type PageLanguage,
  type SearchEngineId,
  type PageOverrides,
  type RequestRule,
  type TabId,
  type SitePromptBadge,
  type TabSnapshot,
} from '../../shared/types.js';
import { withoutHash } from '../address-bar/url.js';
import { unreadCount } from '../../shared/unread.js';
import { leavesFavoriteSite, leavesPinnedSite } from './pinned-home.js';
import { previewKind } from '../../shared/previews.js';
import { PREVIEW_WORLD_ID, type PreviewTab } from './previews.js';
import { REPO_URL, type RepoPromptAction } from '../app/repo-prompt.js';
import {
  applyDeviceMetrics,
  resizeEmulation,
  rotateEmulation,
  scaleEmulation,
  type Emulation,
} from '../devtools/devices.js';
import { attachDebugger, captureFullPage } from '../devtools/page-debugger.js';
import { canViewSource } from '../devtools/page-export.js';
import { NO_OVERRIDES, hasOverrides } from '../devtools/page-overrides.js';
import type { HeaderValue, PausedRequest } from '../devtools/request-rules.js';
import { newTraceparent } from '../agent-bridge/tracing.js';
import { isSameVisit } from '../library/history.js';
import { ERR_ABORTED, errorPageScript, isCertificateError } from '../pages/error-page.js';
import { PROCEED_THREAT_URL, type ThreatGuard } from '../privacy/threat-guard.js';
import { t } from '../../shared/i18n.js';
import {
  internalNavigation,
  isAllowedFrom,
  type UpdateCardAction,
  type DefaultBrowserCardAction,
  type InternalNavigation,
} from '../pages/internal-navigation.js';
import { PROCEED_URL } from '../privacy/certificates.js';
import { PROCEED_HTTP_URL } from '../privacy/https-only.js';
import { MEASURE_STORAGE_SCRIPT, parseStorageUsage, type StorageUsage } from '../privacy/site-data.js';
import { securityState } from '../privacy/site-info.js';
import { shouldArchive } from './auto-archive.js';
import { AutoReloader } from './auto-reload.js';
import { shouldDiscard, type DiscardCandidate } from './memory-saver.js';
import { PagePlacement, devToolsSizeAt, type PaneSlot } from './page-placement.js';
import { DOCK_SIDE_HOOK, dockSideFromMessage } from './devtools-dock.js';
import { resizeWeights } from '../../shared/split-layout.js';
import type { PersistChange, SavedGroups, SavedTab, SavedWindow } from './persistence.js';
import { isActivation, mayOpenWindow, opensInPlace, opensPeek, recordBlocked } from './popups.js';
import { captureHistory, createTab, liveContents, savedTab, type Tab } from './tab.js';
import { mirrorOrder, type MirrorChange, type MirrorState, type MirrorTab } from './shared-tabs.js';
import { edgeColor } from './page-color.js';
import { checkBeforeUnload } from './before-unload.js';
import { keepsPlaying, TabFreezer } from './tab-freezer.js';
import { answerPausedRequest, needsDebugger, pushOverrides, releaseDebugger, rulesFor } from './tab-overrides.js';
import { observeTab, unobserveTab } from './tab-agent.js';
import { captureReference, captureSelection, highlightSelector, startPicking, type PickSession } from './tab-picker.js';
import type { ReferenceCapture } from '../agent-bridge/reference.js';
import { isDevelopmentHost } from '../../shared/hosts.js';
import type { ElementSelection } from '../agent-bridge/selection.js';
import { episodePreview } from '../agent-bridge/timeline.js';
import { PAGE_TEXT_SCRIPT, PAGE_TEXT_WORLD_ID, parsePageText, type PageText } from '../agent-bridge/page-text.js';
import { playwrightTest } from '../agent-bridge/playwright.js';
import { cycleRecentTabs, tabForShortcut, tabListOrder, type TabCycle } from './tab-shortcuts.js';
import { READING_LIST_URL } from '../../shared/reading-list.js';
import type { MediaInfo, MediaSkip } from '../../shared/sidebar-widgets.js';
import {
  MEDIA_READ_SCRIPT,
  MEDIA_TOGGLE_SCRIPT,
  MEDIA_WORLD_ID,
  PIP_ENTER_SCRIPT,
  PIP_EXIT_SCRIPT,
  pipSwitch,
  mediaSeekScript,
  mediaSkipScript,
  parsePageMedia,
  type PageMedia,
} from './media.js';
import {
  canNestGroup,
  groupAncestors,
  groupOrder,
  parseGroupParents,
  pruneGroupParents,
  tabGroupName,
  type TabGroup,
} from '../../shared/tab-groups.js';
import { DEFAULT_SPACE_ID, WORKSPACES_URL } from '../../shared/workspaces.js';
import { BOOSTS_URL, DARK_BACKGROUND } from '../../shared/boosts.js';
import { EASELS_URL } from '../../shared/easels.js';
import { boostOrigin } from '../library/boosts.js';
import { webAppContains } from '../../shared/web-apps.js';
import { bulkCloseTargets, type BulkCloseMode } from './bulk-tabs.js';
import { selectTabIds, moveTabSelection, type TabSelectionMode } from '../../shared/tab-selection.js';
import { TabTranslation } from './tab-translation.js';
import { certificateChainFor, type CertificateDetails } from '../privacy/certificate-details.js';
import { stepZoom } from './zoom.js';
import { appLinkScheme } from '../privacy/app-links.js';
import { MAX_CLOSED_TABS } from './closed-tabs.js';
import { modeFlags, modeOf, type TabMode } from '../../shared/tab-modes.js';
import { tabForBookmark } from '../../shared/bookmarks-panel.js';

const STORAGE_WORLD_ID = 1001;
const MAX_PINCH_ZOOM = 3;
const NO_PAGE_DRAG_CSS = '* { -webkit-app-region: no-drag !important; }';
// Lets the page paint its top edge before the toolbar samples it.
const PAGE_COLOR_DELAYS_MS = [300, 1500];
// Samples at most this often while the page scrolls, plus once after it stops.
const SCROLL_COLOR_INTERVAL_MS = 120;
const SCROLL_COLOR_SETTLE_MS = 200;
const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown']);

type Listen = WebContents['on'];

export function focusNewTabSearch(contents: WebContents): void {
  contents.focus();
  contents
    .executeJavaScript("{ const field = document.getElementById('q'); field?.focus(); field?.select(); }")
    .catch(() => undefined);
}

interface TabManagerOptions {
  newTabOverride?: () => string | null;
  window: BaseWindow;
  pagePreload: string;
  pageTheme: string;
  newTabMarkColor?: (space: string) => string;
  closed: SavedTab[];
  onClosedChanged?: () => void;
  openSettings: (pane?: string) => void;
  privateWindow: boolean;
  session: Session;
  privateSession: Session;
  developerSession?: Session;
  developerWindow?: boolean;
  tabModes?: () => boolean;
  autoDeveloperMode?: () => boolean;
  onPrivateEnded: () => void;
  onAppLink?: (contents: WebContents, url: string, isPrivate: boolean) => void;
  onPagePress?: () => void;
  mayFocusPage?: () => boolean;
  onDeveloperEnded?: () => void;
  freezeBackground: () => boolean;
  keepAwake?: (url: string) => boolean;
  pinnedTabsStayHome?: () => boolean;
  linkPeek?: () => boolean;
  isFavorite?: (url: string) => boolean;
  pictureInPicture?: () => boolean;
  onChange: (persist: PersistChange) => void;
  sharedActivity?: (link: string) => number | null;
  spaceIds?: () => string[];
  spaceSeed?: (id: string) => SavedWindow | null;
  spaceSession?: (space: string) => Session | null;
  onPageSwipe: (direction: 'back' | 'forward') => void;
  onNewTabSearch: (query: string, engine?: SearchEngineId) => void;
  onRepoPrompt: (action: RepoPromptAction) => void;
  onUpdateCard: (action: UpdateCardAction) => void;
  onDefaultBrowserCard: (action: DefaultBrowserCardAction) => Promise<void>;
  onHtmlFullScreenChange: (tabId: TabId, fullScreen: boolean) => void;
  onVisit: (url: string, title: string) => string | null;
  onVisitTitle: (id: string | null, title: string) => void;
  onVisitFavicon: (id: string | null, faviconUrl: string) => void;
  onHistoryDelete: (id: string) => void;
  onHistoryClear: () => void;
  onFindResult: (result: FindResult) => void;
  zoomFor: (url: string, isPrivate: boolean) => number;
  defaultZoom: () => number;
  hasOwnZoom: (url: string, isPrivate: boolean) => boolean;
  onZoom: (url: string, factor: number, isPrivate: boolean) => void;
  hasCertificateException: (url: string) => boolean;
  certificateToken: (url: string) => string | null;
  onCertificateProceed: (token: string, url: string) => boolean;
  popupsAllowed: (url: string, isPrivate: boolean, browsing: Session) => boolean;
  onPageCommand: (page: CommandPage, command: string, params: URLSearchParams, contents: WebContents) => void;
  isBookmarked: (url: string) => boolean;
  // Whether new page views ask for the dark theme synchronously before their first paint.
  darkStart?: () => boolean;
  siteDark?: (url: string) => boolean;
  sitePrompt?: (contents: WebContents | null) => SitePromptBadge | null;
  upgradeHttp: (url: string) => string | null;
  httpsOnlyWarning: (https: string, http: string) => string;
  onProceedHttp: (token: string, currentUrl: string) => string | null;
  confirmHttpRedirect: (url: string, contents: WebContents) => Promise<boolean>;
  onContextMenu: (contents: WebContents, params: ContextMenuParams) => void;
  onPeek: (url: string, isPrivate: boolean, developer: boolean) => void;
  requestRules: () => readonly RequestRule[];
  translation: () => { enabled: boolean; language: PageLanguage };
  agentScope: (tab: { url: string; isPrivate: boolean }) => boolean;
  agentTracing: () => boolean;
  confirmUnload: (tab: Tab) => boolean;
  confirmUnresponsive?: UnresponsivePage;
  threatGuard?: ThreatGuard;
  webAppScope?: string;
  onAppExternal?(url: string): void;
}

export type DetachedTab = Tab;

export const DARK_START_ARG = '--yalqen-dark-start';

function pageWebPreferences(preload: string, darkStart: boolean) {
  return {
    preload,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    additionalArguments: darkStart ? [DARK_START_ARG] : [],
  };
}

export function createPageView(preload: string, session: Session, darkStart = false): WebContentsView {
  return new WebContentsView({ webPreferences: { ...pageWebPreferences(preload, darkStart), session } });
}

interface GroupState {
  collapsed: Set<string>;
  parents: Map<string, string>;
}

export const MAX_SPLIT_PANES = 4;
export type SplitSide = 'left' | 'right';
export type CloseApproval = () => boolean;
// Asked when a page gives no answer to the close check; true discards the page.
export type UnresponsivePage = (title: string) => Promise<boolean>;

function askOnce(ask: UnresponsivePage | undefined): UnresponsivePage | undefined {
  let answer: Promise<boolean> | undefined;
  return ask && ((title) => (answer ??= ask(title)));
}

export type PageReader<T> = (contents: WebContents, backendNodeId: number, view: Rectangle) => Promise<T>;

export type PagePick<T> =
  { status: 'picked'; url: string; value: T } | { status: 'cancelled' | 'failed' | 'unavailable' };

type PickOutcome =
  | { status: 'picked'; selection: ElementSelection }
  | { status: 'referenced'; tabId: TabId; reference: ReferenceCapture }
  | { status: 'cancelled' | 'failed' | 'agent-off' | 'not-local' };

export class TabManager {
  private readonly tabs: Tab[] = [];
  private activeId: TabId | null = null;
  private recentCycle: TabCycle | null = null;
  private readonly lastShown = new WeakMap<Tab, number>();
  private readonly openedPinned = new Map<TabId, TabId | null>();
  // focus() on a page whose renderer has not started yet is lost, so a fresh new tab asks again once its DOM exists,
  // and once more when its window gains focus if the window was still hidden at that point.
  private readonly searchFocusPending = new Map<TabId, 'loading' | 'ready'>();
  private readonly favoriteTabs = new Map<string, TabId>();
  private space = DEFAULT_SPACE_ID;
  private readonly seeded = new Set([DEFAULT_SPACE_ID]);
  private readonly spaceActive = new Map<string, TabId>();
  private readonly groupStates = new Map<string, GroupState>();
  private readonly placement = new PagePlacement((tab) => this.slotOf(tab));
  private readonly splits: TabId[][] = [];
  private shown: Tab[] = [];
  private fullScreenId: TabId | null = null;
  private splitPreview: SplitSide | null = null;
  private readonly splitWeights = new WeakMap<TabId[], number[]>();
  private readonly autoReloader = new AutoReloader(() => this.tabs);
  private readonly freezer: TabFreezer;
  private readonly translation: TabTranslation;
  private picking: PickSession | null = null;
  private readonly closing = new Set<TabId>();
  private media: { tabId: TabId; info: PageMedia | null; updatedAt: number } | null = null;
  private readonly navigations = new WeakMap<Tab, number>();
  private selected = new Set<TabId>();
  private selectionAnchor: TabId | null = null;

  constructor(private readonly options: TabManagerOptions) {
    this.freezer = new TabFreezer({
      enabled: () => options.freezeBackground(),
      isActive: (tab) => this.isVisible(tab),
      keepsAwake: (tab) => this.keepsAwake(tab),
      hasLiveChild: (tab) => this.tabs.some((item) => item.openerId === tab.id && item.view),
      needsDebugger,
      changed: () => this.changed(),
    });
    this.translation = new TabTranslation({
      settings: () => options.translation(),
      changed: () => this.changed(),
    });
  }

  get activeTabId(): TabId | null {
    return this.activeId;
  }

  get activeUrl(): string {
    return this.active()?.url ?? NEW_TAB_URL;
  }

  get showsOnlyNewTab(): boolean {
    return this.shown.every((tab) => tab.url === NEW_TAB_URL);
  }

  get liveCount(): number {
    return this.tabs.filter((tab) => tab.view).length;
  }

  get count(): number {
    return this.tabs.length;
  }

  get tabIds(): Set<TabId> {
    return new Set(this.tabs.map((tab) => tab.id));
  }

  private get here(): Tab[] {
    return this.tabs.filter((tab) => tab.space === this.space);
  }

  private get groups(): GroupState {
    let state = this.groupStates.get(this.space);
    if (!state) this.groupStates.set(this.space, (state = { collapsed: new Set(), parents: new Map() }));
    return state;
  }

  private get collapsedGroups(): Set<string> {
    return this.groups.collapsed;
  }

  private get groupParents(): Map<string, string> {
    return this.groups.parents;
  }

  private set groupParents(parents: Map<string, string>) {
    this.groups.parents = parents;
  }

  get activeSpaceId(): string {
    return this.space;
  }

  private spaceIds(): string[] {
    return [DEFAULT_SPACE_ID, ...(this.options.spaceIds?.() ?? [])];
  }

  switchSpace(id: string): void {
    if (id === this.space || !this.spaceIds().includes(id)) return;
    this.enterSpace(id);
    const remembered = this.spaceActive.get(id);
    const target = this.here.find((tab) => tab.id === remembered) ?? this.listOrder()[0];
    if (target) {
      this.activate(target.id);
    } else {
      this.activeId = null;
      this.open();
    }
  }

  switchSpaceByIndex(index: number): void {
    const id = this.spaceIds()[index];
    if (id !== undefined) this.switchSpace(id);
  }

  syncSpaces(): void {
    const ids = this.spaceIds();
    for (const tab of this.tabs) if (!ids.includes(tab.space)) tab.space = DEFAULT_SPACE_ID;
    if (!ids.includes(this.space)) this.space = DEFAULT_SPACE_ID;
    for (const state of [this.groupStates, this.spaceActive])
      for (const id of state.keys()) if (!ids.includes(id)) state.delete(id);
    for (const id of this.seeded) if (!ids.includes(id)) this.seeded.delete(id);
    this.realignSessions();
    this.changed(true);
  }

  syncNewTabMarkColors(): void {
    for (const tab of this.tabs) this.syncNewTabMarkColor(tab);
  }

  private syncNewTabMarkColor(tab: Tab): void {
    const contents = liveContents(tab);
    if (!contents || withoutHash(contents.getURL()) !== NEW_TAB_URL) return;
    const color = this.options.newTabMarkColor?.(tab.space);
    if (color) contents.send(PageChannel.newTabMarkColor, color);
  }

  private realignSessions(): void {
    let visible = false;
    for (const tab of this.tabs) if (this.dropForeignView(tab)) visible ||= this.visibleIds().includes(tab.id);
    if (visible) this.showVisible();
  }

  private dropForeignView(tab: Tab): boolean {
    const contents = liveContents(tab);
    if (!contents || contents.session === this.sessionFor(tab)) return false;
    tab.history = captureHistory(tab);
    this.destroyView(tab);
    return true;
  }

  private enterSpace(id: string): void {
    if (id === this.space) return;
    if (this.activeId) this.spaceActive.set(this.space, this.activeId);
    this.space = id;
    this.selected.clear();
    this.selectionAnchor = null;
    if (this.seeded.has(id)) return;
    this.seeded.add(id);
    const seed = this.options.spaceSeed?.(id);
    if (!seed?.tabs.length) return;
    this.loadGroups(id, seed);
    const added = seed.tabs.map((saved) => this.createRecord({ ...saved, space: id }));
    this.tabs.push(...added);
    const first = added.find((tab) => tab.id === seed.activeTabId) ?? added[0];
    this.spaceActive.set(id, first.id);
  }

  private loadGroups(space: string, saved: SavedGroups): void {
    const collapsed = new Set<string>();
    if (Array.isArray(saved.collapsedGroups))
      for (const name of saved.collapsedGroups.slice(0, 50)) {
        const valid = tabGroupName(name);
        if (valid) collapsed.add(valid);
      }
    this.groupStates.set(space, { collapsed, parents: parseGroupParents(saved.groupParents) });
  }

  state(): Pick<
    BrowserState,
    | 'tabs'
    | 'listOrder'
    | 'activeTabId'
    | 'selectedTabIds'
    | 'splitTabIds'
    | 'splitGroups'
    | 'splitWeights'
    | 'tabGroups'
    | 'device'
    | 'zoom'
    | 'devToolsDivider'
  > & { activeSpaceId: string } {
    const contents = liveContents(this.active());
    return {
      activeSpaceId: this.space,
      tabs: this.here.map((tab) => this.snapshot(tab)),
      listOrder: this.listOrder().map((tab) => tab.id),
      activeTabId: this.activeId,
      selectedTabIds: this.selectedTabIds,
      splitTabIds: this.splits.flat(),
      splitGroups: this.splits.map((split) => [...split]),
      splitWeights: this.splits.map((split) => this.splitWeights.get(split) ?? null),
      tabGroups: this.groupView(),
      device: this.placement.deviceFrame(this.active()),
      devToolsDivider: this.devToolsDivider,
      zoom: contents ? contents.getZoomFactor() : 1,
    };
  }

  snapshotFor(id: TabId | null = this.activeId): TabSnapshot | null {
    const tab = id ? this.find(id) : undefined;
    return tab ? this.snapshot(tab) : null;
  }

  setPageLayout(bounds: Rectangle): void {
    const { placement } = this;
    const current = placement.bounds;
    const boundsChanged =
      bounds.x !== current.x ||
      bounds.y !== current.y ||
      bounds.width !== current.width ||
      bounds.height !== current.height;
    if (!boundsChanged) return;
    placement.bounds = bounds;
    for (const tab of this.shown) {
      if (tab.view) placement.place(tab, tab.view, true);
    }
    if (this.shown.some((tab) => tab.emulation)) this.changed();
  }

  setPageRadius(radius: number): void {
    if (radius === this.placement.radius) return;
    this.placement.radius = radius;
    for (const tab of this.tabs) {
      if (!tab.emulation) tab.view?.setBorderRadius(radius);
    }
  }

  toggleEmulation(deviceId: DeviceId): void {
    const tab = this.active();
    if (!tab) return;
    this.setEmulation(tab, tab.emulation ? null : { deviceId, landscape: false });
  }

  toggleResponsive(): void {
    const tab = this.active();
    if (!tab) return;
    const responsive = tab.emulation?.deviceId === 'responsive';
    this.setEmulation(tab, responsive ? null : { deviceId: 'responsive', landscape: false });
  }

  selectDevice(deviceId: DeviceId): void {
    const tab = this.active();
    if (!tab) return;
    this.setEmulation(tab, { deviceId, landscape: tab.emulation?.landscape ?? false });
  }

  rotateDevice(): void {
    const tab = this.active();
    if (!tab?.emulation) return;
    this.setEmulation(tab, rotateEmulation(tab.emulation));
  }

  resizeDevice(size: { width: number; height: number }): void {
    const tab = this.active();
    if (tab?.emulation) this.updateDeviceMetrics(tab, resizeEmulation(tab.emulation, size));
  }

  setDeviceScaleFactor(scaleFactor: number): void {
    const tab = this.active();
    if (tab?.emulation) this.updateDeviceMetrics(tab, scaleEmulation(tab.emulation, scaleFactor));
  }

  open(
    url = NEW_TAB_URL,
    {
      activate = true,
      isPrivate,
      developer,
      space = this.space,
    }: { activate?: boolean; isPrivate?: boolean; developer?: boolean; space?: string } = {},
  ): TabId {
    if (this.routeAppNavigation(null, url)) return this.activeId ?? '';
    // Chrome keeps an extension's new tab page out of private windows.
    if (url === NEW_TAB_URL && !(isPrivate ?? this.options.privateWindow) && !developer)
      url = this.options.newTabOverride?.() ?? url;
    const upgraded = this.options.upgradeHttp(url);
    const windowMode = isPrivate === undefined && developer === undefined;
    const tab = this.createRecord(
      { url: upgraded ?? url },
      isPrivate ?? this.options.privateWindow,
      developer ?? (windowMode && ((this.options.developerWindow ?? false) || this.opensInDeveloper(upgraded ?? url))),
    );
    tab.space = this.spaceIds().includes(space) ? space : this.space;
    tab.group = tab.space === this.space ? (this.active()?.group ?? null) : null;
    if (upgraded) tab.upgrade = { https: upgraded, http: url };
    this.tabs.push(tab);
    if (activate) {
      this.activate(tab.id);
    } else {
      this.ensureLive(tab);
      this.changed(true);
    }
    return tab.id;
  }

  activate(id: TabId, animate = false): void {
    const next = this.find(id);
    if (!next) return;
    if (!this.spaceIds().includes(next.space)) next.space = DEFAULT_SPACE_ID;
    this.enterSpace(next.space);
    if (next.group) this.expandGroup(next.group);
    this.selected.clear();
    this.selectionAnchor = id;

    const previous = this.active();
    if (previous && previous !== next) this.searchFocusPending.delete(previous.id);
    if (next.view && next.pageColor === null) this.samplePageColor(next, next.view);
    if (previous === next && next.view) {
      if (next.url !== 'about:blank') next.view.webContents.focus();
      this.changed();
      return;
    }
    if (previous && next.view && this.shown.includes(next) && this.splitOf(previous.id)?.includes(id)) {
      this.activeId = id;
      if (next.url !== 'about:blank') next.view.webContents.focus();
      this.changed();
      return;
    }

    this.activeId = id;
    this.switchPip(previous, next);
    if (next.pinnedUrl && !this.openedPinned.has(id)) {
      this.openedPinned.set(id, this.here.findLast((tab) => !tab.pinnedUrl)?.id ?? null);
    }
    const wasLive = next.view !== null;
    if (!wasLive && next.url === NEW_TAB_URL) this.searchFocusPending.set(id, 'loading');
    this.showVisible();
    const view = next.view!;
    if (next.url !== 'about:blank') view.webContents.focus();
    if (wasLive) view.webContents.send(PageChannel.tabTransition, animate ? Date.now() : null);
    this.changed(true);
  }

  get splitTabIds(): TabId[] {
    return this.splits.flat();
  }

  isShown(id: TabId): boolean {
    return this.shown.some((tab) => tab.id === id);
  }

  get canSplitActive(): boolean {
    return this.activeId !== null && (this.splitOf(this.activeId)?.length ?? 1) < MAX_SPLIT_PANES;
  }

  canSplitWithActive(id: TabId): boolean {
    const active = this.activeId;
    if (!active || active === id || !this.find(id)) return false;
    const split = this.splitOf(active) ?? [active];
    return !split.includes(id) && split.length < MAX_SPLIT_PANES;
  }

  splitWithActive(id: TabId, side: unknown = 'right'): void {
    if (!this.activeId || !this.canSplitWithActive(id)) return;
    const current = this.splitOf(this.activeId) ?? [this.activeId];
    this.splitPreview = null;
    this.split(side === 'left' ? [id, ...current] : [...current, id], true);
  }

  splitInto(id: TabId, target: TabId): void {
    if (id === target || !this.find(id) || !this.find(target)) return;
    const current = this.splitOf(target) ?? [target];
    if (current.includes(id) || current.length >= MAX_SPLIT_PANES) return;
    this.splitPreview = null;
    this.split([...current, id], true);
  }

  splitWithNewTab(): void {
    const active = this.activeId;
    if (!active) return;
    if (this.splitOf(active)) {
      this.unsplit(active);
      return;
    }
    const id = this.open(NEW_TAB_URL, { activate: false });
    this.splitWithActive(id);
    this.searchFocusPending.set(id, 'loading');
    this.activate(id);
  }

  previewSplit(id: TabId | null, side: unknown): void {
    const next = id && this.canSplitWithActive(id) ? (side === 'left' ? 'left' : 'right') : null;
    if (next === this.splitPreview) return;
    this.splitPreview = next;
    for (const tab of this.shown) if (tab.view) void this.placement.place(tab, tab.view, true);
  }

  splitSelected(): void {
    this.split(this.selectedTabIds);
  }

  split(ids: readonly TabId[], keepOrder = false): void {
    const members = new Set(ids.filter((id) => this.find(id)));
    if (members.size < 2 || members.size > MAX_SPLIT_PANES) return;
    for (const id of members) this.leaveSplit(id);
    const ordered = keepOrder
      ? [...members]
      : this.listOrder()
          .map((tab) => tab.id)
          .filter((id) => members.has(id));
    this.splits.push(ordered);
    if (this.activeId && members.has(this.activeId)) {
      this.selected.clear();
      this.showVisible();
      this.changed(true);
    } else {
      this.activate(ordered[0]);
    }
  }

  unsplit(id: TabId): void {
    const split = this.splitOf(id);
    if (!split) return;
    this.splits.splice(this.splits.indexOf(split), 1);
    this.showVisible();
    this.changed(true);
  }

  splitOf(id: TabId | null): TabId[] | undefined {
    return id ? this.splits.find((split) => split.includes(id)) : undefined;
  }

  private leaveSplit(id: TabId): TabId | null {
    const split = this.splitOf(id);
    if (!split) return null;
    split.splice(split.indexOf(id), 1);
    if (split.length < 2) this.splits.splice(this.splits.indexOf(split), 1);
    return split[0] ?? null;
  }

  private visibleIds(): TabId[] {
    const active = this.activeId;
    if (!active) return [];
    const split = this.splitOf(active);
    return split && this.fullScreenId !== active ? split : [active];
  }

  private isVisible(tab: Tab): boolean {
    return this.visibleIds().includes(tab.id);
  }

  private slotOf(tab: Tab): PaneSlot | null {
    const visible = this.visibleIds();
    const index = visible.indexOf(tab.id);
    const preview = this.splitPreview;
    const count = visible.length + (preview ? 1 : 0);
    const weights = preview ? undefined : this.splitWeights.get(visible);
    if (count < 2 || index < 0) return null;
    const slot = { index: index + (preview === 'left' ? 1 : 0), count };
    return weights ? { ...slot, weights } : slot;
  }

  private showVisible(): void {
    const next = this.visibleIds().flatMap((id) => this.find(id) ?? []);
    for (const tab of this.shown) {
      if (next.includes(tab) || !tab.view) continue;
      tab.view.webContents.send(PageChannel.tabTransition, null);
      this.options.window.contentView.removeChildView(tab.view);
      if (tab.devTools) this.options.window.contentView.removeChildView(tab.devTools);
      tab.inactiveSince = Date.now();
      this.lastShown.set(tab, tab.inactiveSince);
      this.freezer.maybeFreeze(tab);
    }
    for (const tab of next) {
      const view = this.ensureLive(tab);
      this.freezer.unfreeze(tab);
      this.placement.place(tab, view);
      if (!this.shown.includes(tab)) {
        this.syncNewTabMarkColor(tab);
        this.options.window.contentView.addChildView(view);
        if (tab.devToolsShown && tab.devTools) this.options.window.contentView.addChildView(tab.devTools);
      }
    }
    this.shown = next;
  }

  focusActive(): boolean {
    const tab = this.active();
    if (!tab?.view || tab.url === 'about:blank') return false;
    this.searchFocusPending.delete(tab.id);
    tab.view.webContents.focus();
    return true;
  }

  close(id: TabId): void {
    const tab = this.find(id);
    if (!tab || this.closing.has(id)) return;
    if (!liveContents(tab)) {
      this.closeApproved(id);
      return;
    }
    this.closing.add(id);
    void this.confirmClose(tab, this.options.confirmUnresponsive).then((allowed) => {
      this.closing.delete(id);
      if (allowed && this.find(id) === tab) this.closeApproved(id);
    });
  }

  get selectedTabIds(): TabId[] {
    return this.selectionOrder()
      .filter((tab) => this.selected.has(tab.id))
      .map((tab) => tab.id);
  }

  private selectionOrder(): Tab[] {
    const ordered = this.listOrder();
    const seen = new Set(ordered.map((tab) => tab.id));
    return [...this.here.filter((tab) => tab.pinnedUrl && !seen.has(tab.id)), ...ordered];
  }

  selectTab(id: TabId, mode: TabSelectionMode): void {
    if (!this.find(id) || !['toggle', 'range'].includes(mode)) return;
    const next = selectTabIds(
      this.selectionOrder().map((tab) => tab.id),
      this.selectedTabIds,
      this.selectionAnchor,
      this.activeId,
      id,
      mode,
    );
    this.selected = new Set(next.ids);
    this.selectionAnchor = next.anchor;
    this.changed();
  }

  clearSelection(): void {
    this.selected.clear();
    this.selectionAnchor = this.activeId;
    this.changed();
  }

  toggleSelectedMute(): void {
    const selected = this.tabs.filter((tab) => this.selected.has(tab.id));
    const muted = !selected.every((tab) => tab.muted);
    for (const tab of selected) {
      tab.muted = muted;
      liveContents(tab)?.setAudioMuted(muted);
    }
    this.changed();
  }

  private listOrder(): Tab[] {
    return tabListOrder(this.here, this.openedPinned, this.liveParents());
  }

  private liveParents(): Map<string, string> {
    this.groupParents = pruneGroupParents(this.groupParents, this.usedGroups());
    return this.groupParents;
  }

  private usedGroups(tabs: readonly Tab[] = this.here): string[] {
    return tabs.flatMap((tab) => (tab.group ? [tab.group] : []));
  }

  private hasGroup(name: string): boolean {
    return groupOrder(this.usedGroups(), this.liveParents()).includes(name);
  }

  private expandGroup(name: string): void {
    for (const group of [name, ...groupAncestors(this.groupParents, name)]) this.collapsedGroups.delete(group);
  }

  groupView(): TabGroup[] {
    const counts = new Map<string, number>();
    for (const name of this.usedGroups()) counts.set(name, (counts.get(name) ?? 0) + 1);
    const parents = this.liveParents();
    return groupOrder(counts.keys(), parents).map((name) => ({
      name,
      count: counts.get(name) ?? 0,
      collapsed: this.collapsedGroups.has(name),
      parent: parents.get(name) ?? null,
    }));
  }

  setTabGroup(id: TabId, value: unknown): boolean {
    const ids = this.selected.has(id) ? this.selected : new Set([id]);
    const name = value === null ? null : tabGroupName(value);
    if (value !== null && !name) return false;
    if (name && !this.hasGroup(name) && this.groupView().length >= 50) return false;
    const parents = this.liveParents();
    const folder = name
      ? this.here.filter((tab) => tab.group && [tab.group, ...groupAncestors(parents, tab.group)].includes(name))
      : [];
    const joining = this.tabs.filter((tab) => ids.has(tab.id) && tab.group !== name);
    let changed = false;
    for (const tab of this.tabs)
      if (ids.has(tab.id)) {
        tab.group = name;
        changed = true;
      }
    if (!changed) return false;
    // A folder sits where its first tab is, so tabs filed into it join its end instead of moving it up the list.
    const last = folder.filter((tab) => !joining.includes(tab)).at(-1);
    if (last && joining.length) {
      const kept = this.tabs.filter((tab) => !joining.includes(tab));
      kept.splice(kept.indexOf(last) + 1, 0, ...joining);
      this.tabs.splice(0, this.tabs.length, ...kept);
    }
    if (name) this.expandGroup(name);
    this.changed(true);
    return true;
  }

  newGroupName(base: string): string {
    const taken = new Set(this.groupView().map((group) => group.name));
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base} ${n}`;
      if (!taken.has(name)) return name;
    }
  }

  groupTargets(name: string): string[] {
    const parents = this.liveParents();
    return this.groupView().flatMap((group) =>
      group.name !== name && group.name !== parents.get(name) && canNestGroup(parents, name, group.name)
        ? [group.name]
        : [],
    );
  }

  moveGroup(value: unknown, parentValue: unknown): boolean {
    const name = tabGroupName(value),
      parent = parentValue === null ? null : tabGroupName(parentValue);
    if (!name || !this.hasGroup(name) || (parentValue !== null && !(parent && this.hasGroup(parent)))) return false;
    if (!canNestGroup(this.groupParents, name, parent)) return false;
    if (parent === null) this.groupParents.delete(name);
    else {
      this.groupParents.set(name, parent);
      this.expandGroup(parent);
    }
    this.changed(true);
    return true;
  }

  // Folder order follows tab order, so the parent's tab slots are refilled in the new sibling order.
  reorderGroup(value: unknown, targetValue: unknown, after: unknown): boolean {
    const name = tabGroupName(value),
      target = tabGroupName(targetValue);
    if (!name || !target || name === target || !this.hasGroup(name) || !this.hasGroup(target)) return false;
    const parents = this.liveParents();
    const parent = parents.get(target) ?? null;
    if (!canNestGroup(parents, name, parent)) return false;
    if (parent === null) parents.delete(name);
    else parents.set(name, parent);
    const siblings = groupOrder(this.usedGroups(), parents).filter(
      (group) => group !== name && (parents.get(group) ?? null) === parent,
    );
    siblings.splice(siblings.indexOf(target) + (after === true ? 1 : 0), 0, name);
    const within = (root: string, group: string) => group === root || groupAncestors(parents, group).includes(root);
    const scope = this.here.filter((tab) => tab.group && (parent === null || within(parent, tab.group)));
    const block = [
      ...scope.filter((tab) => tab.group === parent),
      ...siblings.flatMap((sibling) => scope.filter((tab) => within(sibling, tab.group!))),
    ];
    const slots = scope.map((tab) => this.tabs.indexOf(tab));
    slots.forEach((slot, index) => (this.tabs[slot] = block[index]));
    if (parent) this.expandGroup(parent);
    this.changed(true);
    return true;
  }

  renameGroup(value: unknown, nextValue: unknown): boolean {
    const name = tabGroupName(value),
      next = tabGroupName(nextValue);
    if (!name || !next || !this.hasGroup(name) || (name !== next && this.hasGroup(next))) return false;
    for (const tab of this.here) if (tab.group === name) tab.group = next;
    const rename = (group: string) => (group === name ? next : group);
    this.groupParents = new Map([...this.groupParents].map(([child, parent]) => [rename(child), rename(parent)]));
    if (this.collapsedGroups.delete(name)) this.collapsedGroups.add(next);
    this.changed(true);
    return true;
  }

  toggleGroup(value: unknown): void {
    const name = tabGroupName(value);
    if (!name || !this.hasGroup(name)) return;
    if (!this.collapsedGroups.delete(name)) this.collapsedGroups.add(name);
    this.changed(true);
  }

  removeGroup(value: unknown): void {
    const name = tabGroupName(value);
    if (!name) return;
    const parent = this.liveParents().get(name) ?? null;
    for (const tab of this.here) if (tab.group === name) tab.group = parent;
    this.groupParents.delete(name);
    for (const [child, owner] of this.groupParents)
      if (owner === name) {
        if (parent) this.groupParents.set(child, parent);
        else this.groupParents.delete(child);
      }
    this.collapsedGroups.delete(name);
    this.changed(true);
  }

  toggleSelectedPin(): void {
    const selected = this.tabs.filter((tab) => this.selected.has(tab.id));
    const pin = !selected.every((tab) => tab.pinnedUrl);
    for (const tab of selected) {
      if (!!tab.pinnedUrl !== pin && (tab.pinnedUrl || (!tab.isPrivate && /^https?:/.test(tab.url))))
        this.togglePin(tab.id);
    }
  }

  async closeSelected(): Promise<boolean> {
    const targets = this.selectionOrder().filter((tab) => this.selected.has(tab.id));
    return this.closeGroup(targets, undefined, () => {
      const current = this.selectionOrder().filter((tab) => this.selected.has(tab.id));
      return current.length === targets.length && current.every((tab, index) => tab === targets[index]);
    });
  }

  private cleanableTabs(): Tab[] {
    const visible = this.activeId ? (this.splitOf(this.activeId) ?? [this.activeId]) : [];
    return this.listOrder().filter(
      (tab) =>
        !tab.pinnedUrl && !tab.isPrivate && !visible.includes(tab.id) && !liveContents(tab)?.isCurrentlyAudible(),
    );
  }

  async cleanTabs(): Promise<boolean> {
    const targets = this.cleanableTabs();
    return this.closeGroup(targets, undefined, () => {
      const current = this.cleanableTabs();
      return current.length === targets.length && current.every((tab, index) => tab === targets[index]);
    });
  }

  duplicate(id: TabId): TabId | null {
    const source = this.find(id);
    if (!source) return null;
    const copy = this.createRecord(
      {
        url: source.url,
        title: source.title,
        faviconUrl: source.faviconUrl,
        group: source.group,
        history: structuredClone(captureHistory(source)),
      },
      source.isPrivate,
      source.developer,
    );
    copy.muted = source.muted;
    copy.space = source.space;
    this.tabs.splice(this.indexOf(id) + 1, 0, copy);
    this.activate(copy.id);
    return copy.id;
  }

  private bulkTargets(id: TabId, mode: BulkCloseMode): Tab[] {
    const ordered = this.listOrder();
    const source = this.find(id);
    if (source?.pinnedUrl && !ordered.includes(source)) ordered.unshift(source);
    return bulkCloseTargets(ordered, id, mode);
  }

  canCloseRelated(id: TabId, mode: BulkCloseMode): boolean {
    return this.bulkTargets(id, mode).length > 0;
  }

  async closeRelated(id: TabId, mode: BulkCloseMode): Promise<boolean> {
    const source = this.find(id);
    const targets = this.bulkTargets(id, mode);
    if (!source) return false;
    return this.closeGroup(targets, id, () => {
      const current = this.bulkTargets(id, mode);
      return (
        this.find(id) === source &&
        current.length === targets.length &&
        current.every((tab, index) => tab === targets[index])
      );
    });
  }

  private async closeGroup(targets: Tab[], keepId: TabId | undefined, unchanged: () => boolean): Promise<boolean> {
    if ((keepId && this.closing.has(keepId)) || !targets.length || targets.some((tab) => this.closing.has(tab.id)))
      return false;
    const pagesUnchanged = this.watchClosingPages(targets);
    const unresponsive = askOnce(this.options.confirmUnresponsive);
    if (keepId) this.closing.add(keepId);
    for (const tab of targets) this.closing.add(tab.id);
    try {
      for (const tab of targets) if (!(await this.confirmClose(tab, unresponsive))) return false;
      if (!unchanged() || !pagesUnchanged()) return false;
      if (targets.some((tab) => tab.id === this.activeId)) {
        const retained = keepId ? this.find(keepId) : this.listOrder().find((tab) => !targets.includes(tab));
        if (retained) this.activate(retained.id);
        else this.activeId = null;
      }
      for (const tab of targets.toReversed()) this.closeApproved(tab.id);
      if (this.activeId === null) this.open();
      return true;
    } finally {
      if (keepId) this.closing.delete(keepId);
      for (const tab of targets) this.closing.delete(tab.id);
    }
  }

  private watchClosingPages(tabs: readonly Tab[]): CloseApproval {
    const pages = tabs.map((tab) => {
      const contents = liveContents(tab);
      return { tab, contents, url: contents?.getURL() ?? tab.url, navigation: this.navigations.get(tab) ?? 0 };
    });
    // A tab that closed during the check has nothing left to lose. A pinned tab closes by unloading its page.
    return () =>
      pages.every(
        ({ tab, contents, url, navigation }) =>
          !this.tabs.includes(tab) ||
          (tab.pinnedUrl !== null && !liveContents(tab)) ||
          (liveContents(tab) === contents &&
            (contents?.getURL() ?? tab.url) === url &&
            (this.navigations.get(tab) ?? 0) === navigation),
      );
  }

  // Null means a page refused. An approval that is already false means the pages changed during the check.
  async confirmCloseAll(unresponsive = askOnce(this.options.confirmUnresponsive)): Promise<CloseApproval | null> {
    const tabs = [...this.tabs];
    const pagesUnchanged = this.watchClosingPages(tabs);
    for (const tab of tabs) {
      if (!(await this.confirmClose(tab, unresponsive))) return null;
    }
    return () => this.tabs.every((tab) => tabs.includes(tab)) && pagesUnchanged();
  }

  private async confirmClose(tab: Tab, unresponsive?: UnresponsivePage): Promise<boolean> {
    const contents = liveContents(tab);
    if (!contents) return true;
    // Without a gesture since its last navigation a page cannot hold the close (see will-prevent-unload),
    // so asking it only costs two page round trips, or 15 s when the page is busy.
    if (!tab.interacted) return true;
    // A frozen page runs no script, so the check waits until the page is active again.
    const frozen = tab.frozen;
    const resumed = this.freezer.unfreeze(tab);
    if (frozen) await resumed;
    const answer = await checkBeforeUnload(contents);
    this.freezer.maybeFreeze(tab);
    const allowed = answer ?? (await unresponsive?.(tab.title || tab.url)) ?? false;
    return allowed && (!tab.view || tab.view.webContents === contents);
  }

  private closeApproved(id: TabId): void {
    const index = this.indexOf(id);
    if (index < 0) return;
    this.selected.delete(id);
    if (this.selectionAnchor === id) this.selectionAnchor = null;
    const { pinnedUrl } = this.tabs[index];
    const partner = this.leaveSplit(id);
    const neighbor = this.listNeighbor(id);
    if (pinnedUrl) {
      this.openedPinned.delete(id);
      this.unloadPinned(this.tabs[index], pinnedUrl, partner ?? neighbor);
      return;
    }
    this.reanchorOpenedPinned(id);
    const [tab] = this.tabs.splice(index, 1);

    if (!tab.isPrivate) {
      this.options.closed.push({ ...savedTab(tab), closedAt: Date.now() });
      if (this.options.closed.length > MAX_CLOSED_TABS) this.options.closed.shift();
      this.options.onClosedChanged?.();
    }
    this.destroyView(tab);
    this.autoReloader.sync();
    this.endMode(modeOf(tab));

    const opener = tab.openerId ? this.find(tab.openerId) : undefined;
    if (this.activeId === id) {
      this.activeId = null;
      const next = partner ?? opener?.id ?? neighbor;
      if (next) this.activate(next);
      else this.open();
      return;
    }
    if (opener) this.freezer.maybeFreeze(opener);
    if (partner) this.showVisible();
    this.changed(true);
  }

  private listNeighbor(id: TabId): TabId | null {
    const order = this.listOrder();
    const position = order.findIndex((tab) => tab.id === id);
    if (position < 0) return null;
    return (order[position + 1] ?? order[position - 1])?.id ?? null;
  }

  reopenClosed(id?: string): void {
    if (this.options.privateWindow || this.activeIsPrivate) return;
    const { closed } = this.options;
    const index = id === undefined ? closed.length - 1 : closed.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const [saved] = closed.splice(index, 1);
    this.options.onClosedChanged?.();
    const tab = this.createRecord({ ...saved, id: undefined, space: this.space });
    this.insertAfterActive(tab);
    this.activate(tab.id);
  }

  toggleMedia(id: TabId): void {
    this.runMedia(id, MEDIA_TOGGLE_SCRIPT);
  }

  seekMedia(id: TabId, seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    this.runMedia(id, mediaSeekScript(Math.max(-3600, Math.min(3600, Math.round(seconds)))));
  }

  skipMedia(id: TabId, direction: MediaSkip): void {
    if (direction === 'previous' || direction === 'next') this.runMedia(id, mediaSkipScript(direction));
  }

  mediaState(): MediaInfo | null {
    const tab = this.media ? this.find(this.media.tabId) : undefined;
    const contents = liveContents(tab);
    if (!this.media || !tab || !contents) return null;
    const info = this.media.info;
    const audible = contents.isCurrentlyAudible();
    const host = URL.canParse(tab.url) ? new URL(tab.url).hostname.replace(/^www\./, '') : '';
    return {
      tabId: tab.id,
      title: info?.title || tab.title || host,
      duration: info?.duration ?? null,
      position: info?.position ?? null,
      playing: info && info.position !== null ? !info.paused : audible,
      canPrevious: info?.canPrevious ?? false,
      canNext: info?.canNext ?? false,
      updatedAt: this.media.updatedAt,
    };
  }

  private switchPip(previous: Tab | undefined, next: Tab): void {
    const { enter, exit } = pipSwitch(this.options.pictureInPicture?.() ?? false, previous, next);
    if (exit) {
      next.pip = false;
      void liveContents(next)
        ?.executeJavaScriptInIsolatedWorld(MEDIA_WORLD_ID, [{ code: PIP_EXIT_SCRIPT }], false)
        .catch(() => {});
    }
    const contents = enter ? liveContents(previous) : undefined;
    if (!previous || !contents) return;
    previous.pip = true;
    void contents
      .executeJavaScriptInIsolatedWorld(MEDIA_WORLD_ID, [{ code: PIP_ENTER_SCRIPT }], true)
      .then((entered) => {
        if (entered !== true) previous.pip = false;
      })
      .catch(() => {
        previous.pip = false;
      });
  }

  private runMedia(id: TabId, code: string): void {
    const tab = this.find(id);
    const contents = liveContents(tab);
    if (!tab || !contents) return;
    void this.freezer
      .unfreeze(tab)
      .then(() => contents.executeJavaScriptInIsolatedWorld(MEDIA_WORLD_ID, [{ code }], true))
      .then(() => setTimeout(() => void this.refreshMedia(id), 150))
      .catch(() => {});
  }

  private refreshMedia(id: TabId): Promise<void> {
    const contents = liveContents(this.find(id));
    if (!contents || this.media?.tabId !== id) return Promise.resolve();
    return contents
      .executeJavaScriptInIsolatedWorld(MEDIA_WORLD_ID, [{ code: MEDIA_READ_SCRIPT }], false)
      .then((raw) => {
        if (this.media?.tabId !== id) return;
        const info = parsePageMedia(raw);
        if (info && info.position === null && info.paused && !contents.isCurrentlyAudible()) this.media = null;
        else this.media = { tabId: id, info, updatedAt: Date.now() };
        this.changed();
      })
      .catch(() => {});
  }

  move(id: TabId, toIndex: number): void {
    const here = this.here;
    const from = here.findIndex((tab) => tab.id === id);
    if (from < 0) return;
    const selected = this.selectedTabIds;
    if (
      selected.includes(id) &&
      here.some((tab) => this.selected.has(tab.id) && !!tab.pinnedUrl !== !!here[from].pinnedUrl)
    )
      return;
    const ordered = moveTabSelection(here, selected, id, toIndex);
    const slots = this.tabs.flatMap((tab, index) => (tab.space === this.space ? [index] : []));
    slots.forEach((slot, index) => (this.tabs[slot] = ordered[index]));
    this.changed(true);
  }

  // Sidebar rows mix plain tabs and opened favorites, which sit after an anchor tab instead of at an index.
  moveRow(id: TabId, target: TabId, after: boolean): void {
    const order = this.listOrder().map((tab) => tab.id);
    const selected = this.selectedTabIds;
    const moving = new Set(selected.includes(id) ? selected.filter((item) => order.includes(item)) : [id]);
    if (!order.includes(id) || !order.includes(target) || moving.has(target)) return;
    const rest = order.filter((item) => !moving.has(item));
    rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, ...order.filter((item) => moving.has(item)));
    const rank = new Map(rest.map((item, index) => [item, index]));
    const slots = this.tabs.flatMap((tab, index) => ((!tab.pinnedUrl || tab.group) && rank.has(tab.id) ? [index] : []));
    const sorted = slots.map((slot) => this.tabs[slot]).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    slots.forEach((slot, index) => (this.tabs[slot] = sorted[index]));
    const anchors: [TabId, TabId | null][] = [];
    let anchor: TabId | null = null;
    for (const item of rest) {
      const tab = this.find(item);
      if (!tab?.pinnedUrl) anchor = item;
      else if (!tab.group && this.openedPinned.has(item)) anchors.push([item, anchor]);
    }
    for (const [item] of anchors) this.openedPinned.delete(item);
    for (const [item, value] of anchors) this.openedPinned.set(item, value);
    this.changed(true);
  }

  discard(id: TabId): boolean {
    const tab = this.find(id);
    if (!tab?.view || this.isVisible(tab)) return false;
    tab.history = captureHistory(tab);
    this.destroyView(tab);
    this.changed(true);
    return true;
  }

  discardCandidates(): (DiscardCandidate & { id: TabId })[] {
    const candidates: (DiscardCandidate & { id: TabId })[] = [];
    for (const tab of this.tabs) {
      const contents = liveContents(tab);
      if (!contents) continue;
      candidates.push({
        id: tab.id,
        live: true,
        active: this.isVisible(tab),
        pinned: tab.pinnedUrl !== null,
        loading: tab.loading,
        audible: contents.isCurrentlyAudible() || keepsPlaying(tab),
        devToolsOpen: tab.devToolsShown,
        edited: tab.edited,
        keepAwake: this.keepsAwake(tab),
        inactiveSince: tab.inactiveSince,
      });
    }
    return candidates;
  }

  discardInactive(now: number, afterMinutes: number): number {
    let count = 0;
    for (const candidate of this.discardCandidates()) {
      if (shouldDiscard(candidate, now, afterMinutes) && this.discard(candidate.id)) count++;
    }
    return count;
  }

  archiveInactive(now: number, hours: number): number {
    let count = 0;
    for (const tab of [...this.tabs]) {
      const contents = liveContents(tab);
      const candidate = {
        active: this.isVisible(tab),
        pinned: tab.pinnedUrl !== null,
        private: tab.isPrivate,
        loading: tab.loading,
        playing: !!contents?.isCurrentlyAudible() || keepsPlaying(tab) || tab.playingMedia > 0,
        devToolsOpen: tab.devToolsShown,
        edited: tab.edited,
        autoReload: tab.autoReload !== null,
        hasLiveChild: this.tabs.some((item) => item.openerId === tab.id && !!item.view),
        inactiveSince: Math.max(tab.inactiveSince, this.options.sharedActivity?.(tab.link) ?? 0),
      };
      if (!shouldArchive(candidate, now, hours)) continue;
      this.closeApproved(tab.id);
      count++;
    }
    return count;
  }

  togglePin(id: TabId): void {
    const tab = this.find(id);
    if (!tab) return;
    if (tab.pinnedUrl) {
      tab.pinnedUrl = null;
      this.openedPinned.delete(id);
      this.freezer.maybeFreeze(tab);
    } else {
      if (tab.isPrivate || !/^https?:/.test(tab.url)) return;
      this.reanchorOpenedPinned(id);
      this.openedPinned.set(id, this.previousUnpinnedId(id));
      tab.pinnedUrl = tab.url;
      this.freezer.unfreeze(tab);
    }
    this.changed(true);
  }

  private previousUnpinnedId(id: TabId): TabId | null {
    const space = this.find(id)?.space;
    const mates = this.tabs.filter((tab) => tab.space === space);
    return (
      mates
        .slice(
          0,
          mates.findIndex((tab) => tab.id === id),
        )
        .findLast((tab) => !tab.pinnedUrl)?.id ?? null
    );
  }

  private reanchorOpenedPinned(id: TabId): void {
    const anchor = this.previousUnpinnedId(id);
    for (const [pinnedId, current] of this.openedPinned) {
      if (current === id) this.openedPinned.set(pinnedId, anchor);
    }
  }

  private keepsPinnedHome(tab: Tab, url: string): boolean {
    return (
      tab.pinnedUrl !== null && this.options.pinnedTabsStayHome?.() === true && leavesPinnedSite(tab.pinnedUrl, url)
    );
  }

  private openFromPinned(pinned: Tab, url: string): void {
    const opened = this.find(this.open(url, { activate: true, isPrivate: false }));
    if (opened && opened !== pinned) opened.openerId = pinned.id;
  }

  private peeksLinks(tab: Tab): boolean {
    return tab.id === this.activeId && this.options.linkPeek?.() !== false;
  }

  private peeksFromFavorite(tab: Tab, url: string): boolean {
    if (tab.pinnedUrl !== null || !this.peeksLinks(tab)) return false;
    for (const [favorite, id] of this.favoriteTabs) {
      if (id === tab.id && this.options.isFavorite?.(favorite)) return leavesFavoriteSite(favorite, tab.url, url);
    }
    return false;
  }

  private leavePinned(pinned: Tab, url: string): void {
    if (this.peeksLinks(pinned)) this.options.onPeek(url, pinned.isPrivate, pinned.developer);
    else this.openFromPinned(pinned, url);
  }

  private unloadPinned(tab: Tab, pinnedUrl: string, neighbor: TabId | null): void {
    this.destroyView(tab);
    tab.url = pinnedUrl;
    tab.history = null;
    tab.failed = false;
    tab.upgrade = null;
    tab.blockedPopups = [];
    if (this.activeId !== tab.id) {
      this.showVisible();
      this.changed(true);
      return;
    }
    if (neighbor) this.activate(neighbor);
    else this.open();
  }

  blockedPopups(): string[] {
    return [...(this.active()?.blockedPopups ?? [])];
  }

  openBlockedPopup(url: string): void {
    const tab = this.active();
    if (!tab) return;
    tab.blockedPopups = tab.blockedPopups.filter((item) => item !== url);
    this.open(url, { isPrivate: tab.isPrivate, developer: tab.developer });
  }

  clearBlockedPopups(): void {
    const tab = this.active();
    if (!tab || tab.blockedPopups.length === 0) return;
    tab.blockedPopups = [];
    this.changed();
  }

  toggleMute(id: TabId): void {
    const tab = this.find(id);
    if (!tab) return;
    tab.muted = !tab.muted;
    liveContents(tab)?.setAudioMuted(tab.muted);
    this.changed();
  }

  navigate(url: string): void {
    const tab = this.active();
    if (!tab) return;
    if (this.keepsPinnedHome(tab, url)) {
      this.openFromPinned(tab, url);
      return;
    }
    if (this.routeAppNavigation(tab, url)) return;
    if (modeOf(tab) === 'normal' && this.opensInDeveloper(url)) {
      void this.setMode(tab.id, 'developer', url);
      return;
    }
    const upgraded = this.options.upgradeHttp(url);
    tab.upgrade = upgraded ? { https: upgraded, http: url } : null;
    if (upgraded) url = upgraded;
    if (!tab.view && tab.emulation) {
      tab.url = url;
      tab.history = null;
      this.ensureLive(tab);
      return;
    }
    void this.ensureLive(tab).webContents.loadURL(url);
  }

  openHistory(): void {
    this.openSingle(HISTORY_URL);
  }

  openArchive(): void {
    this.openSingle(ARCHIVE_URL);
  }

  openDownloads(): void {
    this.openSingle(DOWNLOADS_URL);
  }

  openBookmarks(): void {
    this.openSingle(BOOKMARKS_URL);
  }
  openReadingList(): void {
    this.openSingle(READING_LIST_URL);
  }

  openWorkspaces(): void {
    this.openSingle(WORKSPACES_URL);
  }

  openBoosts(): void {
    const site = boostOrigin(this.active()?.url);
    const url = site ? `${BOOSTS_URL}?site=${encodeURIComponent(site)}` : BOOSTS_URL;
    const existing = this.tabs.find((tab) => tab.url.startsWith(BOOSTS_URL));
    if (!existing) this.open(url);
    else {
      this.activate(existing.id);
      if (site) this.navigate(url);
    }
  }

  openEasels(): void {
    this.openSingle(EASELS_URL);
  }

  openSettings(pane?: string): void {
    this.options.openSettings(pane);
  }

  certificateChain(): CertificateDetails[] | null {
    const contents = liveContents(this.active());
    return contents ? certificateChainFor(contents.session, contents.getURL()) : null;
  }

  activeContents(): WebContents | null {
    return liveContents(this.active());
  }

  async restoreViewport(tabId: TabId, contents: WebContents): Promise<void> {
    if (contents.isDestroyed() || !contents.debugger.isAttached()) return;
    const tab = this.tabs.find((entry) => entry.id === tabId);
    if (tab && liveContents(tab) === contents && tab.emulation) {
      const frame = this.placement.deviceFrame(tab)!;
      await applyDeviceMetrics(contents, tab.emulation, frame.scale);
    } else {
      await contents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    }
  }

  viewSource(): void {
    const tab = this.active();
    if (tab && canViewSource(tab.url))
      this.open(`view-source:${tab.url}`, { isPrivate: tab.isPrivate, developer: tab.developer });
  }

  activePage(): { url: string; title: string } | null {
    const tab = this.active();
    return tab ? { url: tab.url, title: tab.title } : null;
  }

  reloadPages(prefix: string): void {
    setImmediate(() => {
      for (const tab of this.tabs) {
        const contents = liveContents(tab);
        if (contents && tab.url.startsWith(prefix)) contents.reload();
      }
    });
  }

  openOrActivate(url: string): void {
    const remembered = this.favoriteTabs.get(url);
    const existing =
      (remembered && this.find(remembered)) || this.here.find((tab) => tab.url === url && !tab.isPrivate);
    if (existing) {
      existing.space = this.space;
      this.dropForeignView(existing);
      this.favoriteTabs.set(url, existing.id);
      this.activate(existing.id);
    } else this.favoriteTabs.set(url, this.open(url));
  }

  private openSingle(url: string): void {
    const existing = this.here.find((tab) => tab.url.startsWith(url));
    if (existing) this.activate(existing.id);
    else this.open(url);
  }

  goBack(): boolean {
    const history = liveContents(this.active())?.navigationHistory;
    if (!history?.canGoBack()) return false;
    history.goBack();
    return true;
  }

  goForward(): boolean {
    const history = liveContents(this.active())?.navigationHistory;
    if (!history?.canGoForward()) return false;
    history.goForward();
    return true;
  }

  reload(): void {
    liveContents(this.active())?.reload();
  }

  async approveExtensionReload(
    contents: WebContents,
  ): Promise<{ current(): boolean; reload(): Promise<boolean> } | null> {
    const tab = this.tabs.find((item) => liveContents(item) === contents);
    if (!tab) return null;
    const navigation = this.navigations.get(tab) ?? 0;
    const input = tab.activatedAt;
    const url = contents.getURL();
    const valid = (reloading = false) =>
      !contents.isDestroyed() &&
      liveContents(tab) === contents &&
      this.tabs.includes(tab) &&
      contents.getURL() === url &&
      tab.activatedAt === input &&
      ((this.navigations.get(tab) ?? 0) === navigation ||
        (reloading && (this.navigations.get(tab) ?? 0) === navigation + 1));
    if (!(await this.confirmClose(tab)) || !valid()) return null;
    let used = false;
    return {
      current: () => !used && valid(),
      reload: () => {
        if (used || !valid()) return Promise.resolve(false);
        used = true;
        this.freezer.unfreeze(tab);
        return new Promise((resolve) => {
          let done = false;
          const finish = (success: boolean) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (!contents.isDestroyed()) {
              contents.off('will-prevent-unload', authorize);
              contents.off('did-finish-load', loaded);
              contents.off('did-fail-load', failed);
              contents.off('destroyed', destroyed);
              this.freezer.maybeFreeze(tab);
            }
            resolve(success);
          };
          const authorize = (event: Electron.Event) => {
            if (valid(true)) event.preventDefault();
          };
          const loaded = () => finish(valid(true));
          const failed = (_event: unknown, code: number, _description: string, _url: string, main: boolean) => {
            if (main && code !== -3) finish(false);
          };
          const destroyed = () => finish(false);
          const timer = setTimeout(() => finish(false), 15_000);
          contents.prependListener('will-prevent-unload', authorize);
          contents.on('did-finish-load', loaded);
          contents.on('did-fail-load', failed);
          contents.on('destroyed', destroyed);
          try {
            contents.reload();
          } catch {
            finish(false);
          }
        });
      },
    };
  }

  reloadIgnoringCache(): void {
    liveContents(this.active())?.reloadIgnoringCache();
  }

  activeOverrides(): PageOverrides {
    return this.active()?.overrides ?? NO_OVERRIDES;
  }

  updateOverrides(patch: Partial<PageOverrides>): void {
    const tab = this.active();
    const contents = liveContents(tab);
    if (!tab || !contents) return;
    const previous = tab.overrides;
    const next = { ...previous, ...patch };
    if ((Object.keys(next) as (keyof PageOverrides)[]).every((key) => next[key] === previous[key])) return;
    tab.overrides = next;
    this.changed();
    this.applyOverrides(tab, contents)
      .then(() => {
        const userAgentChanged = next.userAgent !== previous.userAgent;
        if (userAgentChanged && tab.overrides === next && !contents.isDestroyed() && contents.getURL() !== '') {
          contents.reload();
        }
      })
      .catch((error: unknown) => {
        console.warn('[overrides] could not apply page overrides:', error);
        if (tab.overrides !== next) return;
        tab.overrides = previous;
        this.changed();
        this.applyOverrides(tab, contents).catch(() => undefined);
      });
  }

  previewTab(id: TabId | null, url: string): PreviewTab | null {
    const kind = previewKind(url);
    if (!id && !kind) return null;
    const tab = id
      ? this.find(id)
      : this.tabs.find(
          (candidate) => previewKind(candidate.url) === kind && new URL(candidate.url).host === new URL(url).host,
        );
    if (tab?.isPrivate || (id && !tab)) return null;
    return tab ? { id: tab.id, url: tab.url, contents: liveContents(tab) } : { id: null, url, contents: null };
  }

  async readForPreview(contents: WebContents, code: string): Promise<unknown> {
    const tab = this.tabs.find((candidate) => liveContents(candidate) === contents);
    if (!tab || contents.isDestroyed()) return null;
    const wasFrozen = tab.frozen;
    this.freezer.unfreeze(tab);
    try {
      return await contents.executeJavaScriptInIsolatedWorld(PREVIEW_WORLD_ID, [{ code }]);
    } finally {
      if (wasFrozen) this.freezer.maybeFreeze(tab);
    }
  }

  async pageText(id: TabId, timeoutMs = 2000): Promise<PageText | null> {
    const tab = this.find(id);
    const contents = tab?.view?.webContents;
    if (!tab || !contents || contents.isDestroyed()) return null;
    const wasFrozen = tab.frozen;
    this.freezer.unfreeze(tab);
    const read = contents
      .executeJavaScriptInIsolatedWorld(PAGE_TEXT_WORLD_ID, [{ code: PAGE_TEXT_SCRIPT }])
      .then(parsePageText, () => null);
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
    const text = await Promise.race([read, timeout]);
    if (wasFrozen) this.freezer.maybeFreeze(tab);
    return text;
  }

  async measureActiveStorage(timeoutMs = 500): Promise<StorageUsage | null> {
    const contents = this.activeContents();
    if (!contents) return null;
    const measured = contents
      .executeJavaScriptInIsolatedWorld(STORAGE_WORLD_ID, [{ code: MEASURE_STORAGE_SCRIPT }])
      .then(parseStorageUsage, () => null);
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
    return Promise.race([measured, timeout]);
  }

  refreshRequestRules(): void {
    for (const tab of this.tabs) {
      const contents = liveContents(tab);
      if ((!tab.overrides.requestRules && !tab.agent) || !contents) continue;
      this.applyOverrides(tab, contents).catch((error: unknown) => {
        console.warn('[request-rules] could not refresh interception:', error);
      });
    }
  }

  private applyOverrides(tab: Tab, contents: WebContents): Promise<void> {
    return pushOverrides(tab, contents, this.options.requestRules(), this.options.agentTracing());
  }

  toggleTranslation(): void {
    const tab = this.active();
    if (tab) this.translation.toggle(tab);
  }

  canTranslateSelection(): boolean {
    return this.translation.canTranslateSelection();
  }

  translateSelection(contents: WebContents): void {
    this.translation.translateSelection(contents);
  }

  setAutoReload(seconds: number | null): void {
    const tab = this.active();
    if (!tab) return;
    tab.autoReload = seconds ? { seconds, dueAt: Date.now() + seconds * 1000 } : null;
    this.freezer.unfreeze(tab);
    this.autoReloader.sync();
    this.changed();
  }

  async captureActive(fullPage: boolean): Promise<{ png: Buffer; title: string; url: string } | null> {
    const tab = this.active();
    const contents = liveContents(tab);
    if (!tab || !contents) return null;
    const { title, url } = tab;
    try {
      const png = fullPage ? await captureFullPage(contents) : (await contents.capturePage()).toPNG();
      return { png, title, url };
    } finally {
      if (fullPage) releaseDebugger(tab, contents);
    }
  }

  stop(): void {
    liveContents(this.active())?.stop();
  }

  syncAgent(): void {
    for (const tab of this.tabs) this.syncAgentFor(tab, tab.url);
  }

  observedTabs(): Tab[] {
    return this.tabs.filter((tab) => tab.agent && liveContents(tab));
  }

  observedTab(id: TabId): { tab: Tab; contents: WebContents } | null {
    const tab = this.find(id);
    const contents = liveContents(tab);
    return tab?.agent && contents ? { tab, contents } : null;
  }

  get isPicking(): boolean {
    return this.picking !== null;
  }

  cancelPicking(): void {
    this.picking?.cancel();
  }

  async pickElement(agentOn: boolean): Promise<PickOutcome> {
    const tab = this.active();
    const contents = liveContents(tab);
    if (!tab || !contents) return { status: 'cancelled' };
    if (!tab.agent) {
      if (!agentOn && isDevelopmentUrl(tab.url)) return { status: 'agent-off' };
      return this.pickReference(tab, contents);
    }
    this.picking?.cancel();
    const session = startPicking(contents);
    this.picking = session;
    contents.focus();
    const backendNodeId = await session.result;
    if (this.picking === session) this.picking = null;
    const runtime = tab.agent;
    if (backendNodeId === null || !runtime || contents.isDestroyed()) return { status: 'cancelled' };
    try {
      const selection = await captureSelection(contents, backendNodeId, tab);
      runtime.selections.push(selection);
      return { status: 'picked', selection };
    } catch (error) {
      console.warn(`[picker] could not read the element: ${(error as Error).message}`);
      return { status: 'failed' };
    }
  }

  private async pickReference(tab: Tab, contents: WebContents): Promise<PickOutcome> {
    if (tab.isPrivate || !/^https?:/.test(tab.url)) return { status: 'not-local' };
    this.picking?.cancel();
    try {
      attachDebugger(contents);
    } catch {
      return { status: 'failed' };
    }
    const session = startPicking(contents);
    this.picking = session;
    contents.focus();
    try {
      const backendNodeId = await session.result;
      if (backendNodeId === null || contents.isDestroyed()) return { status: 'cancelled' };
      const reference = await captureReference(contents, backendNodeId, { url: tab.url, title: tab.title });
      return { status: 'referenced', tabId: tab.id, reference };
    } catch (error) {
      console.warn(`[picker] could not read the reference: ${(error as Error).message}`);
      return { status: 'failed' };
    } finally {
      if (this.picking === session) this.picking = null;
      if (!contents.isDestroyed()) releaseDebugger(tab, contents);
    }
  }

  async pickPage<T>(read: PageReader<T>): Promise<PagePick<T>> {
    const tab = this.active();
    const contents = liveContents(tab);
    if (!tab?.view || !contents) return { status: 'cancelled' };
    if (tab.isPrivate || !/^https?:/.test(tab.url)) return { status: 'unavailable' };
    this.picking?.cancel();
    try {
      attachDebugger(contents);
    } catch {
      return { status: 'failed' };
    }
    const session = startPicking(contents);
    this.picking = session;
    contents.focus();
    try {
      const backendNodeId = await session.result;
      if (backendNodeId === null || contents.isDestroyed()) return { status: 'cancelled' };
      return { status: 'picked', url: tab.url, value: await read(contents, backendNodeId, tab.view.getBounds()) };
    } catch (error) {
      console.warn(`[picker] could not read the page: ${(error as Error).message}`);
      return { status: 'failed' };
    } finally {
      if (this.picking === session) this.picking = null;
      if (!contents.isDestroyed()) releaseDebugger(tab, contents);
    }
  }

  async highlightSelection(selectionId: string): Promise<boolean> {
    for (const tab of this.observedTabs()) {
      const selection = [...(tab.agent?.selections.values() ?? [])].find((item) => item.id === selectionId);
      const contents = liveContents(tab);
      if (!selection || !contents) continue;
      this.activate(tab.id);
      return highlightSelector(contents, selection.selector);
    }
    return false;
  }

  async setAgentRules(id: TabId, rules: RequestRule[]): Promise<void> {
    const found = this.observedTab(id);
    if (!found?.tab.agent) return;
    found.tab.agent.rules = rules;
    await this.applyOverrides(found.tab, found.contents);
    this.changed();
  }

  agentPlaywrightTest(episodeId: string): string | null {
    const tab = this.active();
    const episode = tab?.agent?.timeline.episodes.values().find((item) => item.id === episodeId);
    return tab && episode ? playwrightTest(episode, tab.url) : null;
  }

  markAgentRead(id: TabId): void {
    const tab = this.find(id);
    if (!tab) return;
    tab.agentReadAt = Date.now();
    this.changed();
  }

  reloadTab(id: TabId, ignoreCache: boolean): void {
    const tab = this.find(id);
    const contents = liveContents(tab);
    if (!tab || !contents) return;
    this.freezer.unfreeze(tab);
    if (ignoreCache) contents.reloadIgnoringCache();
    else contents.reload();
  }

  private traceHeaders(tab: Tab, paused: PausedRequest): HeaderValue[] {
    if (!tab.agent || !this.options.agentTracing()) return [];
    if (paused.resourceType !== 'Fetch' && paused.resourceType !== 'XHR') return [];
    if (!isSameOrigin(paused.request.url, tab.url)) return [];
    const { traceId, header } = newTraceparent();
    tab.agent.traceRequest(traceId, paused.networkId ?? paused.requestId);
    return [{ name: 'traceparent', value: header }];
  }

  private syncAgentFor(tab: Tab, url: string): void {
    const contents = liveContents(tab);
    if (!contents) return;
    const inScope = this.options.agentScope({ url, isPrivate: tab.isPrivate && !tab.developer });
    if (inScope === (tab.agent !== null)) return;
    const done = inScope ? observeTab(tab, contents) : unobserveTab(tab, contents);
    this.changed();
    void done.then(() => this.changed());
  }

  applyDefaultZoom(): void {
    for (const tab of this.tabs) {
      const contents = liveContents(tab);
      if (!contents || this.options.hasOwnZoom(tab.url, tab.isPrivate)) continue;
      contents.setZoomFactor(this.options.defaultZoom());
    }
    this.changed();
  }

  zoom(direction: 1 | -1 | 0): void {
    const tab = this.active();
    if (tab?.view) this.zoomView(tab, tab.view, direction);
  }

  findInPage(text: string, forward: boolean, next: boolean): void {
    const contents = this.active()?.view?.webContents;
    if (!contents) return;
    if (text === '') {
      contents.stopFindInPage('clearSelection');
      this.options.onFindResult({ active: 0, matches: 0 });
      return;
    }
    contents.findInPage(text, { forward, findNext: !next });
  }

  stopFind(id: TabId): void {
    liveContents(this.find(id))?.stopFindInPage('keepSelection');
  }

  applyFreezeSetting(): void {
    for (const tab of this.tabs) {
      if (this.options.freezeBackground() && !this.keepsAwake(tab)) this.freezer.maybeFreeze(tab);
      else this.freezer.unfreeze(tab);
    }
    this.changed();
  }

  private keepsAwake(tab: Tab): boolean {
    return this.options.keepAwake?.(tab.url) ?? false;
  }

  toggleDevTools(): void {
    const tab = this.active();
    if (tab?.devToolsShown) this.closeDevTools(tab);
    else this.openDevTools(tab);
  }

  openDevTools(tab = this.active()): void {
    const contents = liveContents(tab);
    if (!tab || !contents) return;
    if (!tab.devTools) {
      const tools = new WebContentsView();
      tab.devTools = tools;
      contents.setDevToolsWebContents(tools.webContents);
      const gone = () => {
        if (tab.devTools === tools) this.devToolsEnded(tab);
      };
      tools.webContents.once('destroyed', gone);
      tools.webContents.on('render-process-gone', gone);
      tools.webContents.on(
        'did-finish-load',
        () => void tools.webContents.executeJavaScript(DOCK_SIDE_HOOK).catch(() => undefined),
      );
      tools.webContents.on('console-message', (event) => this.devToolsDockChanged(event.message));
    }
    if (tab.devToolsShown) return;
    tab.devToolsShown = true;
    contents.openDevTools({ mode: this.placement.devToolsSide, activate: false });
    this.showDevTools(tab);
    this.changed();
  }

  closeDevTools(tab: Tab | undefined = this.active()): void {
    if (!tab?.devToolsShown) return;
    tab.devToolsShown = false;
    liveContents(tab)?.closeDevTools();
    if (tab.devTools) this.options.window.contentView.removeChildView(tab.devTools);
    if (tab.view) void this.placement.place(tab, tab.view, true);
    this.freezer.maybeFreeze(tab);
    this.changed();
  }

  inspect(contents: WebContents, x: number, y: number): void {
    const tab = this.tabs.find((item) => item.view?.webContents === contents);
    if (tab) this.openDevTools(tab);
    contents.inspectElement(x, y);
  }

  resizeSplit(index: number, x: number): void {
    const split = this.splitOf(this.activeId);
    if (!split || !Number.isInteger(index) || index < 0 || index >= split.length - 1 || !Number.isFinite(x)) return;
    this.splitWeights.set(
      split,
      resizeWeights(this.placement.bounds, this.splitWeights.get(split), split.length, index, x),
    );
    for (const shown of this.shown) if (shown.view) void this.placement.place(shown, shown.view, true);
    this.changed();
  }

  resizeDevTools(position: number): void {
    const tab = this.active();
    if (!tab?.devToolsShown || !Number.isFinite(position)) return;
    const side = this.placement.devToolsSide;
    this.placement.devToolsSizes[side] = devToolsSizeAt(this.placement.area(tab), side, position);
    for (const shown of this.shown) if (shown.view) void this.placement.place(shown, shown.view, true);
    this.changed();
  }

  private devToolsDockChanged(message: string): void {
    const side = dockSideFromMessage(message);
    if (!side || side === this.placement.devToolsSide) return;
    this.placement.devToolsSide = side;
    for (const shown of this.shown) if (shown.view) void this.placement.place(shown, shown.view, true);
    this.changed();
  }

  get devToolsDivider(): ReturnType<PagePlacement['devToolsDivider']> {
    const tab = this.active();
    return tab && this.isVisible(tab) ? this.placement.devToolsDivider(tab) : null;
  }

  private devToolsEnded(tab: Tab): void {
    const tools = tab.devTools;
    if (!tools) return;
    const wasShown = tab.devToolsShown;
    tab.devTools = null;
    tab.devToolsShown = false;
    if (this.options.window.isDestroyed()) return;
    this.options.window.contentView.removeChildView(tools);
    const contents = tools.webContents as WebContents | undefined;
    if (contents && !contents.isDestroyed()) contents.close();
    if (!wasShown) return;
    if (tab.view) void this.placement.place(tab, tab.view, true);
    this.freezer.maybeFreeze(tab);
    this.changed();
  }

  private showDevTools(tab: Tab): void {
    if (!tab.devTools || !tab.view || !this.shown.includes(tab)) return;
    void this.placement.place(tab, tab.view, true);
    this.options.window.contentView.addChildView(tab.devTools);
  }

  selectByIndex(index: number): void {
    const parents = this.liveParents();
    const shown = (tab: Tab) =>
      !tab.group || ![tab.group, ...groupAncestors(parents, tab.group)].some((name) => this.collapsedGroups.has(name));
    const tab = tabForShortcut(this.listOrder().filter(shown), index);
    if (tab) this.activate(tab.id);
  }

  selectRelative(offset: number): void {
    const here = this.here;
    if (here.length < 2 || !this.activeId) return;
    const count = here.length;
    const index = (((here.findIndex((tab) => tab.id === this.activeId) + offset) % count) + count) % count;
    this.activate(here[index].id);
  }

  selectRecent(offset: number): void {
    if (!this.activeId) return;
    const visible = this.visibleIds();
    const tabs = this.listOrder().map((tab) => ({
      id: tab.id,
      usedAt: visible.includes(tab.id) ? Infinity : (this.lastShown.get(tab) ?? 0),
    }));
    this.recentCycle = cycleRecentTabs(tabs, this.activeId, offset, Date.now(), this.recentCycle);
    if (this.recentCycle) this.activate(this.recentCycle.ids[this.recentCycle.index]);
  }

  restore(session: SavedWindow, url?: string, space?: string): void {
    const ids = this.spaceIds();
    this.loadGroups(DEFAULT_SPACE_ID, session);
    for (const [id, saved] of Object.entries(session.spaceGroups ?? {}).slice(0, 50))
      if (ids.includes(id)) this.loadGroups(id, saved);
    for (const id of session.seededSpaces ?? []) if (ids.includes(id)) this.seeded.add(id);
    for (const saved of session.tabs) {
      const tab = this.createRecord(saved);
      if (!ids.includes(tab.space)) tab.space = DEFAULT_SPACE_ID;
      this.tabs.push(tab);
    }
    const active = session.activeTabId ? this.find(session.activeTabId) : undefined;
    if (active) {
      this.activate(active.id);
    } else {
      this.open(url, { space });
    }
  }

  importIntoSpace(saved: SavedWindow, space: string, keepLinks = false): void {
    let state = this.groupStates.get(space);
    if (!state) this.groupStates.set(space, (state = { collapsed: new Set(), parents: new Map() }));
    const existing = new Set(
      groupOrder(this.usedGroups(this.tabs.filter((tab) => tab.space === space)), state.parents),
    );
    for (const [name, parent] of parseGroupParents(saved.groupParents))
      if (!state.parents.has(name) && canNestGroup(state.parents, name, parent)) state.parents.set(name, parent);
    for (const name of saved.collapsedGroups ?? []) if (!existing.has(name)) state.collapsed.add(name);
    this.tabs.push(
      ...saved.tabs.map((tab) => this.createRecord({ ...tab, link: keepLinks ? tab.link : randomUUID(), space })),
    );
    this.changed(true);
  }

  replacePins(saved: SavedWindow, space: string): void {
    const pinned = this.tabs.filter((tab) => tab.space === space && tab.pinnedUrl);
    const lostActive = pinned.some((tab) => tab.id === this.activeId);
    for (const tab of pinned) {
      this.leaveSplit(tab.id);
      this.openedPinned.delete(tab.id);
      this.selected.delete(tab.id);
      this.destroyView(tab);
      this.tabs.splice(this.tabs.indexOf(tab), 1);
      this.options.closed.push({ ...savedTab(tab), closedAt: Date.now() });
      if (this.options.closed.length > MAX_CLOSED_TABS) this.options.closed.shift();
    }
    if (pinned.length) this.options.onClosedChanged?.();
    if (pinned.some((tab) => tab.id === this.spaceActive.get(space))) this.spaceActive.delete(space);
    this.autoReloader.sync();
    this.importIntoSpace({ ...saved, tabs: saved.tabs.filter((tab) => tab.pinnedUrl) }, space, true);
    if (!lostActive) return;
    this.activeId = null;
    const target = this.listOrder()[0];
    if (target) this.activate(target.id);
    else this.open();
  }

  mirrorState(): MirrorState {
    const favorites = new Set(this.favoriteTabs.values());
    const tabs: MirrorTab[] = this.tabs
      .filter(
        (tab) => this.mirrors(tab) && !favorites.has(tab.id) && (tab.pinnedUrl !== null || tab.url !== NEW_TAB_URL),
      )
      .map((tab) => ({
        link: tab.link,
        url: tab.url,
        title: tab.title,
        faviconUrl: tab.faviconUrl,
        pinnedUrl: tab.pinnedUrl,
        group: tab.group,
        space: tab.space,
        inactiveSince: this.isVisible(tab) ? Date.now() : tab.inactiveSince,
      }));
    const groupParents = Object.fromEntries(
      [...this.groupStates].map(([space, state]) => [space, Object.fromEntries(state.parents)]),
    );
    return { tabs, groupParents };
  }

  activityOf(link: string): number | null {
    const tab = this.tabs.find((item) => item.link === link && this.mirrors(item));
    if (!tab) return null;
    return this.isVisible(tab) ? Date.now() : tab.inactiveSince;
  }

  applyMirror({ state, added, removed }: MirrorChange): void {
    const spaces = this.spaceIds();
    const byLink = new Map(this.tabs.filter((tab) => this.mirrors(tab)).map((tab) => [tab.link, tab]));
    let next: TabId | null | undefined;
    let changed = false;
    const visible = this.visibleIds().join();
    for (const link of removed) {
      const tab = byLink.get(link);
      // A copy with unsaved input stays here; closing it elsewhere must not lose what was typed.
      if (!tab || (tab.edited && liveContents(tab))) continue;
      if (tab.id === this.activeId) next = this.leaveSplit(tab.id) ?? this.listNeighbor(tab.id);
      this.dropMirrored(tab);
      byLink.delete(link);
      changed = true;
    }
    for (const source of state.tabs) {
      if (!spaces.includes(source.space)) continue;
      const tab = byLink.get(source.link);
      if (tab) {
        changed = this.updateMirrored(tab, source) || changed;
        continue;
      }
      if (!added.has(source.link)) continue;
      const copy = this.createRecord({ ...source, id: undefined });
      this.tabs.push(copy);
      byLink.set(source.link, copy);
      this.seeded.add(source.space);
      changed = true;
    }
    const slots = this.tabs.flatMap((tab, index) => (this.mirrors(tab) ? [index] : []));
    const ordered = mirrorOrder(
      slots.map((slot) => this.tabs[slot]),
      (tab) => tab.link,
      state.tabs.map((tab) => tab.link),
    );
    slots.forEach((slot, index) => {
      if (this.tabs[slot] === ordered[index]) return;
      this.tabs[slot] = ordered[index];
      changed = true;
    });
    for (const [space, parents] of Object.entries(state.groupParents)) {
      if (
        !spaces.includes(space) ||
        JSON.stringify(Object.fromEntries(this.groupParentsOf(space))) === JSON.stringify(parents)
      )
        continue;
      this.setGroupParentsOf(space, parseGroupParents(parents));
      changed = true;
    }
    if (!changed) return;
    this.autoReloader.sync();
    const active = this.active();
    if (next !== undefined || !active || active.space !== this.space) {
      this.activeId = null;
      const target = (next && this.find(next)) || this.listOrder()[0];
      if (target) this.activate(target.id);
      else this.open();
      return;
    }
    if (this.visibleIds().join() !== visible) this.showVisible();
    this.changed(true);
  }

  private mirrors(tab: Tab): boolean {
    return !tab.isPrivate && !tab.developer;
  }

  private updateMirrored(tab: Tab, source: MirrorTab): boolean {
    let changed = false;
    if (tab.pinnedUrl !== source.pinnedUrl) {
      tab.pinnedUrl = source.pinnedUrl;
      if (!tab.pinnedUrl) this.openedPinned.delete(tab.id);
      changed = true;
    }
    if (tab.group !== source.group) {
      tab.group = source.group;
      changed = true;
    }
    if (tab.space !== source.space) {
      this.leaveSplit(tab.id);
      tab.space = source.space;
      this.seeded.add(source.space);
      changed = true;
    }
    if (!tab.view && tab.url !== source.url) {
      tab.url = source.url;
      tab.title = source.title;
      tab.faviconUrl = source.faviconUrl;
      tab.history = null;
      changed = true;
    }
    if (source.inactiveSince > tab.inactiveSince && !this.isVisible(tab)) tab.inactiveSince = source.inactiveSince;
    return changed;
  }

  private dropMirrored(tab: Tab): void {
    this.leaveSplit(tab.id);
    this.reanchorOpenedPinned(tab.id);
    this.openedPinned.delete(tab.id);
    this.selected.delete(tab.id);
    if (this.selectionAnchor === tab.id) this.selectionAnchor = null;
    if (this.fullScreenId === tab.id) this.fullScreenId = null;
    if (this.spaceActive.get(tab.space) === tab.id) this.spaceActive.delete(tab.space);
    this.shown = this.shown.filter((item) => item !== tab);
    this.destroyView(tab);
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    this.endMode(modeOf(tab));
  }

  private groupParentsOf(space: string): Map<string, string> {
    return this.groupStates.get(space)?.parents ?? new Map();
  }

  private setGroupParentsOf(space: string, parents: Map<string, string>): void {
    const state = this.groupStates.get(space);
    if (state) state.parents = parents;
    else this.groupStates.set(space, { collapsed: new Set(), parents });
  }

  toSavedWindow(only?: string): SavedWindow {
    const kept = this.tabs.filter((tab) => !tab.isPrivate && (only === undefined || tab.space === only));
    const groupsOf = (space: string): SavedGroups => {
      const used = this.usedGroups(kept.filter((tab) => tab.space === space));
      const state = this.groupStates.get(space);
      const parents = pruneGroupParents(state?.parents ?? new Map(), used);
      const names = new Set(groupOrder(used, parents));
      return {
        ...(state?.collapsed.size && {
          collapsedGroups: Array.from(state.collapsed).filter((name) => names.has(name)),
        }),
        ...(parents.size && { groupParents: Object.fromEntries(parents) }),
      };
    };
    const active = only === undefined || only === this.space ? this.activeId : this.spaceActive.get(only);
    const spaceGroups = Object.fromEntries(
      [...new Set(kept.map((tab) => tab.space))]
        .filter((space) => space !== DEFAULT_SPACE_ID)
        .map((space) => [space, groupsOf(space)]),
    );
    const seeded = [...this.seeded].filter((id) => id !== DEFAULT_SPACE_ID);
    return {
      activeTabId: kept.some((tab) => tab.id === active) ? active! : (kept[0]?.id ?? null),
      tabs: kept.map((tab) => ({
        ...savedTab(tab),
        link: tab.link,
        inactiveSince: this.isVisible(tab) ? Date.now() : tab.inactiveSince,
      })),
      ...groupsOf(only ?? DEFAULT_SPACE_ID),
      ...(only === undefined && Object.keys(spaceGroups).length && { spaceGroups }),
      ...(only === undefined && seeded.length && { seededSpaces: seeded }),
    };
  }

  hasContents(contents: WebContents): boolean {
    return this.tabs.some((tab) => tab.view?.webContents === contents);
  }

  openContents(url: string | null, activate: boolean): WebContents | null {
    const previous = this.activeId;
    const id = this.open(url ?? undefined, { activate, isPrivate: false });
    if (id === previous) return null;
    const tab = this.find(id);
    if (tab && activate && previous) tab.openerId = previous;
    return liveContents(tab) ?? null;
  }

  closeContents(contents: WebContents): boolean {
    const tab = this.tabs.find((candidate) => candidate.view?.webContents === contents);
    if (tab) this.close(tab.id);
    return tab !== undefined;
  }

  isActiveContents(contents: WebContents): boolean {
    return this.activeContents() === contents;
  }

  extensionControl(contents: WebContents) {
    const tab = this.tabs.find((candidate) => candidate.view?.webContents === contents);
    if (!tab) return null;
    const { id } = tab;
    return {
      index: this.here.findIndex((candidate) => candidate.id === id),
      pinned: tab.pinnedUrl !== null,
      muted: tab.muted,
      activate: () => this.activate(id),
      move: (index: number) => this.move(id, index),
      duplicate: () => {
        const copy = this.duplicate(id);
        return copy ? liveContents(this.find(copy)) : null;
      },
      discard: () => this.discard(id),
      setPinned: (pinned: boolean) => {
        if ((tab.pinnedUrl !== null) !== pinned) this.togglePin(id);
      },
      setMuted: (muted: boolean) => {
        if (tab.muted !== muted) this.toggleMute(id);
      },
      group: tab.group,
      setGroup: (value: string | null) => {
        const name = value === null ? null : tabGroupName(value);
        if (value !== null && !name) return false;
        if (name && !this.hasGroup(name) && this.groupView().length >= 50) return false;
        if (tab.group === name) return true;
        tab.group = name;
        if (name) this.expandGroup(name);
        this.changed(true);
        return true;
      },
    };
  }

  extensionGroups() {
    return {
      list: () => this.groupView(),
      newName: (base: string) => this.newGroupName(base),
      rename: (name: string, next: string) => name === next || this.renameGroup(name, next),
      setCollapsed: (name: string, collapsed: boolean) => {
        if (this.collapsedGroups.has(name) !== collapsed) this.toggleGroup(name);
      },
    };
  }

  suggestionTabs(): { id: TabId; title: string; url: string }[] {
    return this.tabs.filter((tab) => tab.id !== this.activeId).map(({ id, title, url }) => ({ id, title, url }));
  }

  get hasPrivateTabs(): boolean {
    return this.tabs.some((tab) => tab.isPrivate && !tab.developer);
  }

  get hasDeveloperTabs(): boolean {
    return this.tabs.some((tab) => tab.developer);
  }

  private endMode(mode: TabMode): void {
    if (mode === 'developer' && !this.hasDeveloperTabs) this.options.onDeveloperEnded?.();
    if (mode === 'private' && !this.hasPrivateTabs) this.options.onPrivateEnded();
  }

  get canSwitchMode(): boolean {
    return this.modesOn && !this.options.privateWindow && !this.options.webAppScope;
  }

  private get modesOn(): boolean {
    return this.options.tabModes?.() ?? false;
  }

  get activeMode(): TabMode {
    const tab = this.active();
    if (tab) return modeOf(tab);
    if (this.options.developerWindow) return 'developer';
    return this.options.privateWindow ? 'private' : 'normal';
  }

  openPage(url: string): TabId {
    const tab = tabForBookmark(url, this.here, this.activeId);
    if (!tab) return this.open(url, { isPrivate: false });
    this.activate(tab.id);
    return tab.id;
  }

  openInActiveMode(url?: string): TabId {
    if (!this.modesOn) return this.open(url);
    const mode = this.activeMode === 'normal' && this.opensInDeveloper(url) ? 'developer' : this.activeMode;
    return this.open(url, modeFlags(mode));
  }

  openChatLink(url: string): void {
    const tab = this.active();
    const switchesMode = tab && modeOf(tab) === 'normal' && this.opensInDeveloper(url);
    if (tab && !switchesMode && this.peeksLinks(tab)) this.options.onPeek(url, tab.isPrivate, tab.developer);
    else this.openInActiveMode(url);
  }

  private opensInDeveloper(url?: string): boolean {
    return (
      !!url &&
      (this.options.autoDeveloperMode?.() ?? false) &&
      this.canSwitchMode &&
      /^https?:/i.test(url) &&
      isDevelopmentUrl(url)
    );
  }

  modeOfContents(contents: WebContents): TabMode {
    const tab = this.tabs.find((item) => item.view?.webContents === contents);
    if (tab) return modeOf(tab);
    if (this.options.developerWindow) return 'developer';
    return this.options.privateWindow ? 'private' : 'normal';
  }

  activeSession(): Session {
    const tab = this.active();
    return this.sessionFor({
      isPrivate: tab?.isPrivate ?? this.options.privateWindow,
      developer: tab?.developer ?? this.options.developerWindow ?? false,
      space: tab?.space ?? this.space,
    });
  }

  tabSession(id: TabId): Session | null {
    const tab = this.find(id);
    return tab ? this.sessionFor(tab) : null;
  }

  async setMode(id: TabId, mode: TabMode, target?: string): Promise<boolean> {
    const tab = this.find(id);
    if (!tab || !this.canSwitchMode || modeOf(tab) === mode) return false;
    const url = target ?? (liveContents(tab)?.getURL() || tab.url);
    if (tab.pinnedUrl) {
      this.open(url, modeFlags(mode));
      return true;
    }
    if (!(await this.confirmClose(tab)) || !this.tabs.includes(tab) || modeOf(tab) === mode) return false;
    const previous = modeOf(tab);
    this.destroyView(tab);
    Object.assign(tab, modeFlags(mode));
    tab.devToolsOnLoad = mode === 'developer';
    tab.url = url;
    tab.history = null;
    tab.failed = false;
    tab.upgrade = null;
    tab.edited = false;
    tab.interacted = false;
    tab.blockedPopups = [];
    tab.visitId = null;
    if (this.visibleIds().includes(tab.id)) this.showVisible();
    this.endMode(previous);
    this.changed(true);
    return true;
  }

  detach(id: TabId): DetachedTab | null {
    const index = this.indexOf(id);
    const tab = this.tabs[index];
    if (!tab || this.tabs.length < 2) return null;
    const position = this.here.indexOf(tab);
    const partner = this.leaveSplit(id);
    this.shown = this.shown.filter((item) => item !== tab);
    if (this.fullScreenId === id) this.fullScreenId = null;
    this.selected.delete(id);
    if (this.selectionAnchor === id) this.selectionAnchor = null;
    this.reanchorOpenedPinned(id);
    this.openedPinned.delete(id);
    this.tabs.splice(index, 1);
    this.freezer.unfreeze(tab);
    tab.detachListeners?.();
    tab.detachListeners = null;
    if (tab.view) this.options.window.contentView.removeChildView(tab.view);
    if (tab.devTools) this.options.window.contentView.removeChildView(tab.devTools);
    this.options.onHtmlFullScreenChange(tab.id, false);
    this.autoReloader.sync();
    if (this.activeId === id) {
      this.activeId = null;
      const mates = this.here;
      const next = partner ?? mates[Math.min(position, mates.length - 1)]?.id;
      if (next) this.activate(next);
      else this.open();
    } else {
      if (partner) this.showVisible();
      this.changed(true);
    }
    return tab;
  }

  adopt(tab: DetachedTab): void {
    // A moved tab is new to this window, so closing it in the window it left cannot close it here.
    tab.link = randomUUID();
    tab.space = this.space;
    this.insertAfterActive(tab);
    this.dropForeignView(tab);
    if (tab.view) this.attachListeners(tab, tab.view);
    this.autoReloader.sync();
    this.activate(tab.id);
  }

  get activeIsPrivate(): boolean {
    return this.active()?.isPrivate ?? false;
  }

  isPrivateContents(contents: WebContents): boolean {
    return this.tabs.some((tab) => tab.isPrivate && tab.view?.webContents === contents);
  }

  destroyAll(): void {
    for (const tab of this.tabs) {
      tab.autoReload = null;
      this.destroyView(tab);
    }
    this.autoReloader.sync();
  }

  private createRecord(saved: Partial<SavedTab> & { url: string }, isPrivate = false, developer = false): Tab {
    const tab = createTab(saved, isPrivate, developer);
    if (!this.modesOn) tab.devToolsOnLoad = false;
    return tab;
  }

  private insertAfterActive(tab: Tab): void {
    const active = this.active();
    const index = active && !active.pinnedUrl ? this.indexOf(active.id) + 1 : this.tabs.length;
    this.tabs.splice(index, 0, tab);
  }

  private ensureLive(tab: Tab): WebContentsView {
    if (tab.view) return tab.view;
    if (tab.pinnedUrl && this.options.pinnedTabsStayHome?.() && tab.url !== tab.pinnedUrl) {
      tab.url = tab.pinnedUrl;
      tab.history = null;
      tab.failed = false;
      tab.upgrade = null;
    }

    const view = this.createPageView(tab.isPrivate, tab.developer, tab.space);
    const emulated = this.mount(tab, view);
    if (emulated) {
      void emulated.then(() => {
        if (tab.view === view) this.load(tab, view);
      });
    } else {
      this.load(tab, view);
    }
    return view;
  }

  createPageView(isPrivate: boolean, developer = false, space = this.space): WebContentsView {
    return createPageView(
      this.options.pagePreload,
      this.sessionFor({ isPrivate, developer, space }),
      this.options.darkStart?.() ?? false,
    );
  }

  private openDevToolsWhenReady(tab: Tab, view: WebContentsView): void {
    tab.devToolsOnLoad = false;
    const open = () => {
      if (tab.view === view) this.openDevTools(tab);
    };
    if (view.webContents.getURL()) setImmediate(open);
    else view.webContents.once('dom-ready', open);
  }

  private sessionFor({ isPrivate, developer, space }: Pick<Tab, 'isPrivate' | 'developer' | 'space'>): Session {
    if (developer) return this.options.developerSession ?? this.options.privateSession;
    if (isPrivate) return this.options.privateSession;
    return this.options.spaceSession?.(space) ?? this.options.session;
  }

  adoptView(
    view: WebContentsView,
    page: { url: string; title: string; isPrivate: boolean; developer?: boolean; interacted: boolean; edited: boolean },
  ): TabId {
    const opener = this.active();
    const tab = this.createRecord({ url: page.url, title: page.title }, page.isPrivate, page.developer ?? false);
    tab.space = this.space;
    tab.openerId = opener?.id ?? null;
    tab.group = opener?.group ?? null;
    tab.loading = view.webContents.isLoading();
    tab.loadingSince = tab.loading ? Date.now() : null;
    tab.interacted = page.interacted;
    tab.edited = page.edited;
    tab.visitId = page.isPrivate ? null : this.options.onVisit(page.url, page.title);
    this.insertAfterActive(tab);
    this.mount(tab, view);
    this.dropForeignView(tab);
    this.activate(tab.id);
    return tab.id;
  }

  // A dark site keeps a dark view behind it, so reloads and navigations do not flash white before the first paint.
  private pageBackground(url: string): string {
    if (url === NEW_TAB_URL) return '#00000000';
    return /^https?:/.test(url) && this.options.siteDark?.(url) ? DARK_BACKGROUND : '#ffffff';
  }

  private mount(tab: Tab, view: WebContentsView): Promise<void> | null {
    view.setBackgroundColor(this.pageBackground(tab.url));
    if (tab.muted) view.webContents.setAudioMuted(true);
    tab.view = view;
    this.attachListeners(tab, view);
    if (tab.devToolsOnLoad) this.openDevToolsWhenReady(tab, view);
    this.syncAgentFor(tab, tab.url);
    return this.placement.place(tab, view);
  }

  private openChild(
    url: string,
    opener: Tab,
    webContents: WebContents | undefined,
    webPreferences: WebPreferences,
  ): WebContents {
    const tab = this.createRecord({ url }, opener.isPrivate, opener.developer);
    tab.space = opener.space;
    tab.openerId = opener.id;
    this.tabs.push(tab);
    let view: WebContentsView;
    if (webContents) {
      // An adopted WebContents keeps only the preferences given here, so the preload would be dropped.
      view = new WebContentsView({ webContents, webPreferences });
      this.mount(tab, view);
    } else {
      view = this.ensureLive(tab);
    }
    this.activate(tab.id);
    return view.webContents;
  }

  private load(tab: Tab, view: WebContentsView): void {
    const history = tab.history;
    tab.history = null;
    const contents = view.webContents;
    if (history && history.entries.length > 0) {
      contents.navigationHistory.restore({ entries: history.entries, index: history.index }).catch(() => {
        if (tab.view === view && !contents.isDestroyed() && contents.navigationHistory.length() === 0) {
          void contents.loadURL(tab.url);
        }
      });
    } else {
      void contents.loadURL(tab.url);
    }
  }

  private zoomView(tab: Tab, view: WebContentsView, direction: 1 | -1 | 0): void {
    const contents = view.webContents;
    const factor = direction === 0 ? this.options.defaultZoom() : stepZoom(contents.getZoomFactor(), direction);
    contents.setZoomFactor(factor);
    this.options.onZoom(contents.getURL(), factor, tab.isPrivate);
    this.changed();
  }

  private updateDeviceMetrics(tab: Tab, emulation: Emulation): void {
    if (emulation === tab.emulation) return;
    tab.emulation = emulation;
    if (tab.view) void this.placement.place(tab, tab.view, true);
    this.changed();
  }

  private setEmulation(tab: Tab, emulation: Emulation | null): void {
    const wasEmulated = tab.emulation !== null;
    tab.emulation = emulation;
    const view = tab.view;
    if (view) {
      const applied = emulation ? this.placement.place(tab, view) : this.placement.clearDevice(tab, view);
      void (applied ?? Promise.resolve()).then(async () => {
        const contents = view.webContents;
        if (hasOverrides(tab.overrides) && tab.view === view && !contents.isDestroyed()) {
          await this.applyOverrides(tab, contents).catch((error: unknown) => {
            console.warn('[overrides] could not restore page overrides:', error);
          });
        }
        if (wasEmulated !== (emulation !== null) && !contents.isDestroyed() && contents.getURL() !== '') {
          contents.reload();
        }
      });
    }
    this.changed();
  }

  // Pages can repaint without navigating when the theme changes; hidden tabs are sampled again once activated.
  refreshPageColors(): void {
    for (const tab of this.tabs) {
      if (tab.id !== this.activeId) tab.pageColor = null;
      else if (tab.view) this.samplePageColor(tab, tab.view);
    }
  }

  private samplePageColor(tab: Tab, view: WebContentsView): void {
    for (const delay of PAGE_COLOR_DELAYS_MS) this.samplePageColorAfter(tab, view, delay);
  }

  private samplePageColorAfter(tab: Tab, view: WebContentsView, delay: number): void {
    setTimeout(() => void this.capturePageColor(tab, view), delay);
  }

  private async capturePageColor(tab: Tab, view: WebContentsView): Promise<void> {
    const color = await this.readPageColor(tab, view);
    if (color !== undefined) this.setPageColor(tab, color);
  }

  private async readPageColor(tab: Tab, view: WebContentsView): Promise<string | null | undefined> {
    const contents = view.webContents;
    if (tab.view !== view || contents.isDestroyed() || tab.url === NEW_TAB_URL) return undefined;
    const { width } = this.placement.bounds;
    if (width <= 0) return undefined;
    const image = await contents.capturePage({ x: 0, y: 0, width, height: 4 }).catch(() => null);
    if (!image || image.isEmpty() || tab.view !== view) return undefined;
    const size = image.getSize();
    const bitmap = image.toBitmap();
    const scale = Math.sqrt(bitmap.length / 4 / (size.width * size.height)) || 1;
    return edgeColor(bitmap, Math.round(size.width * scale), Math.round(size.height * scale));
  }

  private setPageColor(tab: Tab, color: string | null): void {
    if (color === tab.pageColor) return;
    tab.pageColor = color;
    this.changed('lazy');
  }

  // Mid-scroll, a color must show in two reads in a row, so content sliding under the toolbar does not flicker it.
  private scrollColorSampler(tab: Tab, view: WebContentsView): () => void {
    let capturing = false;
    let lastCapture = 0;
    let candidate: string | null | undefined;
    let trailing: ReturnType<typeof setTimeout> | undefined;
    const capture = (settled: boolean) => {
      if (tab.id !== this.activeId) return;
      if (capturing) {
        if (settled) trailing = setTimeout(() => capture(true), SCROLL_COLOR_INTERVAL_MS);
        return;
      }
      capturing = true;
      lastCapture = Date.now();
      void this.readPageColor(tab, view)
        .then((color) => {
          if (color === undefined) return;
          if (settled || color === candidate) this.setPageColor(tab, color);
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

  private attachListeners(tab: Tab, view: WebContentsView): void {
    const contents = view.webContents;
    const disposers: (() => void)[] = [];
    const listen = ((event: string, listener: (...args: never[]) => void) => {
      contents.on(event as never, listener);
      disposers.push(() => contents.off(event as never, listener));
      return contents;
    }) as unknown as Listen;
    tab.detachListeners = () => {
      for (const dispose of disposers) dispose();
    };
    this.listenForInput(tab, view, listen);
    this.listenForPageChrome(tab, view, listen);
    this.listenForWindowRequests(tab, contents, listen);
    this.listenForPageState(tab, view, listen);
    this.listenForLoads(tab, view, listen, disposers);
  }

  private listenForInput(tab: Tab, view: WebContentsView, listen: Listen): void {
    const contents = view.webContents;
    const sampleAfterScroll = this.scrollColorSampler(tab, view);
    listen('before-input-event', (_event, input) => {
      const modifier = input.control || input.meta || input.alt || input.shift;
      if (input.type === 'keyDown' && input.key === 'Escape' && !modifier && tab.loading) contents.stop();
      if (input.type === 'keyDown' && SCROLL_KEYS.has(input.key)) sampleAfterScroll();
    });
    // A left-button drag covers the scrollbar thumb.
    listen('input-event', (_event, input) => {
      if (input.type === 'mouseWheel' || (input.type === 'mouseMove' && input.modifiers?.includes('leftbuttondown'))) {
        sampleAfterScroll();
      }
    });

    const allowPinch = () => void contents.setVisualZoomLevelLimits(1, MAX_PINCH_ZOOM).catch(() => {});
    allowPinch();
    listen('did-navigate', allowPinch);

    const activatePane = () => {
      if (tab.id === this.activeId || !this.shown.includes(tab)) return;
      this.activeId = tab.id;
      this.selectionAnchor = tab.id;
      this.changed();
    };
    listen('focus', activatePane);

    listen('ipc-message', (event, channel, direction) => {
      // A pane that already holds focus fires no focus event, so a press must activate it too.
      if (channel === PageChannel.pointerDown) return activatePane();
      if (channel !== PageChannel.swipe || event.senderFrame !== contents.mainFrame || tab.id !== this.activeId) return;
      if (direction === 'back' || direction === 'forward') this.options.onPageSwipe(direction);
    });

    listen('zoom-changed', (_event, direction) => this.zoomView(tab, view, direction === 'in' ? 1 : -1));
  }

  focusPendingSearch(): void {
    const tab = this.active();
    if (tab && this.searchFocusPending.get(tab.id) === 'ready') this.tryFocusSearch(tab, false);
  }

  private tryFocusSearch(tab: Tab, retryOnWindowFocus: boolean): void {
    const contents = liveContents(tab);
    const wanted = contents !== null && tab.id === this.activeId && tab.url === NEW_TAB_URL;
    const windowFocused = this.options.window.isFocused();
    const allowed = windowFocused && (this.options.mayFocusPage?.() ?? true);
    if (wanted && !windowFocused && retryOnWindowFocus) {
      this.searchFocusPending.set(tab.id, 'ready');
      return;
    }
    this.searchFocusPending.delete(tab.id);
    if (wanted && allowed) focusNewTabSearch(contents);
  }

  private listenForPageChrome(tab: Tab, view: WebContentsView, listen: Listen): void {
    const contents = view.webContents;
    listen('dom-ready', () => {
      if (this.searchFocusPending.get(tab.id) === 'loading') this.tryFocusSearch(tab, true);
      this.syncNewTabMarkColor(tab);
      // Electron honors -webkit-app-region in pages (Chrome ignores it), so sites built for their own desktop apps turn into window drag areas.
      void contents.insertCSS(NO_PAGE_DRAG_CSS, { cssOrigin: 'user' }).catch(() => {});
    });
    listen('did-navigate', (_event, url) => {
      tab.edited = false;
      tab.interacted = false;
      view.setBackgroundColor(this.pageBackground(url));
      const factor = this.options.zoomFor(url, tab.isPrivate);
      if (Math.abs(contents.getZoomFactor() - factor) > 0.001) contents.setZoomFactor(factor);
    });

    listen('context-menu', (_event, params) => this.options.onContextMenu(contents, params));

    listen('found-in-page', (_event, result) => {
      if (tab.id !== this.activeId || result.matches === undefined) return;
      this.options.onFindResult({ active: result.activeMatchOrdinal ?? 0, matches: result.matches });
    });

    listen('enter-html-full-screen', () => {
      this.fullScreenId = tab.id;
      this.showVisible();
      this.options.onHtmlFullScreenChange(tab.id, true);
    });
    listen('leave-html-full-screen', () => {
      if (this.fullScreenId === tab.id) {
        this.fullScreenId = null;
        this.showVisible();
      }
      this.options.onHtmlFullScreenChange(tab.id, false);
    });
  }

  private listenForWindowRequests(tab: Tab, contents: WebContents, listen: Listen): void {
    listen('will-prevent-unload', (event) => {
      if (event.defaultPrevented) return;
      if (!tab.interacted || this.options.confirmUnload(tab)) event.preventDefault();
    });
    listen('will-navigate', (event) => {
      if (this.routeAppNavigation(tab, event.url)) {
        event.preventDefault();
        return;
      }
      if (this.keepsPinnedHome(tab, event.url)) {
        event.preventDefault();
        this.leavePinned(tab, event.url);
        return;
      }
      // Only a click peeks: a favorite that sends itself to a login page must load it in place.
      if (mayOpenWindow(tab.activatedAt, Date.now(), false) && this.peeksFromFavorite(tab, event.url)) {
        event.preventDefault();
        this.options.onPeek(event.url, tab.isPrivate, tab.developer);
        return;
      }
      const navigation = internalNavigation(event.url);
      if (navigation) {
        event.preventDefault();
        if (isAllowedFrom(navigation, contents.getURL())) this.runInternalNavigation(tab, contents, navigation);
        return;
      }
      const upgraded = this.options.upgradeHttp(event.url);
      if (!upgraded) return;
      event.preventDefault();
      tab.upgrade = { https: upgraded, http: event.url };
      void contents.loadURL(upgraded);
    });
    listen('input-event', (_event, input) => {
      if (input.type === 'mouseDown') this.options.onPagePress?.();
      if (isActivation(input.type)) {
        tab.activatedAt = Date.now();
        tab.interacted = true;
      }
      if (input.type === 'char') tab.edited = true;
    });
    contents.setWindowOpenHandler(({ url, disposition, features }) => {
      if (appLinkScheme(url)) {
        this.options.onAppLink?.(contents, url, tab.isPrivate);
        return { action: 'deny' };
      }
      if (
        mayOpenWindow(
          tab.activatedAt,
          Date.now(),
          this.options.popupsAllowed(contents.getURL(), tab.isPrivate, contents.session),
        )
      ) {
        tab.activatedAt = 0;
        const leavesHome =
          disposition === 'foreground-tab' &&
          features === '' &&
          ((this.keepsPinnedHome(tab, url) && this.peeksLinks(tab)) || this.peeksFromFavorite(tab, url));
        if (opensPeek(disposition, features, url) || leavesHome) {
          this.options.onPeek(url, tab.isPrivate, tab.developer);
          return { action: 'deny' };
        }
        if (opensInPlace(url) && !this.options.upgradeHttp(url)) {
          // Pages opened with window.open become tabs too, so they need the tab preload and its early dark theme.
          const webPreferences = pageWebPreferences(this.options.pagePreload, this.options.darkStart?.() ?? false);
          return {
            action: 'allow',
            outlivesOpener: true,
            overrideBrowserWindowOptions: { webPreferences },
            createWindow: (options) =>
              this.openChild(url, tab, (options as { webContents?: WebContents }).webContents, webPreferences),
          };
        }
        this.open(url, { isPrivate: tab.isPrivate, developer: tab.developer });
        return { action: 'deny' };
      }
      tab.blockedPopups = recordBlocked(tab.blockedPopups, url);
      this.changed();
      return { action: 'deny' };
    });
  }

  private listenForPageState(tab: Tab, view: WebContentsView, listen: Listen): void {
    const contents = view.webContents;
    listen('destroyed', () => {
      setImmediate(() => {
        if (tab.view !== view || this.find(tab.id) !== tab) return;
        tab.detachListeners = null;
        this.destroyView(tab);
        this.close(tab.id);
      });
    });
    listen('page-title-updated', (_event, title) => {
      if (tab.url === contents.getURL()) this.options.onVisitTitle(tab.visitId, title);
      if (this.media?.tabId === tab.id) void this.refreshMedia(tab.id);
      const unread = unreadCount(contents.getURL(), title, tab.unread);
      if (tab.title === title && tab.unread === unread) return;
      tab.title = title;
      tab.unread = unread;
      this.changed('lazy');
    });
    listen('page-favicon-updated', (_event, favicons) => {
      const faviconUrl = favicons[0] ?? null;
      if (faviconUrl && tab.url === contents.getURL()) this.options.onVisitFavicon(tab.visitId, faviconUrl);
      if (tab.faviconUrl === faviconUrl) return;
      tab.faviconUrl = faviconUrl;
      this.changed('lazy');
    });
    listen('did-start-loading', () => {
      if (!tab.loading) tab.loadingSince = Date.now();
      tab.loading = true;
      this.changed();
    });
    listen('did-stop-loading', () => {
      tab.loading = false;
      tab.loadingSince = null;
      this.syncAgentFor(tab, tab.url);
      this.options.onVisitTitle(tab.visitId, contents.getTitle());
      this.freezer.maybeFreeze(tab);
      this.changed();
    });
    listen('audio-state-changed', ({ audible }) => {
      if (audible || tab.soundAt) tab.soundAt = Date.now();
      if (audible) this.media = { tabId: tab.id, info: null, updatedAt: Date.now() };
      const read = this.media?.tabId === tab.id ? this.refreshMedia(tab.id) : Promise.resolve();
      if (!audible) void read.then(() => this.freezer.freezeAfterGap(tab));
      this.changed();
    });
    listen('media-started-playing', () => {
      tab.playingMedia++;
    });
    listen('media-paused', () => {
      tab.playingMedia = Math.max(0, tab.playingMedia - 1);
      if (tab.soundAt) tab.soundAt = Date.now();
      this.freezer.freezeAfterGap(tab);
    });
    listen('did-navigate', () => {
      tab.playingMedia = 0;
      tab.soundAt = 0;
      tab.pip = false;
    });
    listen('devtools-closed', () => {
      this.devToolsEnded(tab);
      this.freezer.maybeFreeze(tab);
    });
    listen('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
      if (isMainFrame) this.options.threatGuard?.navigating(contents, url);
      if (!isMainFrame || isSameDocument) return;
      this.navigations.set(tab, (this.navigations.get(tab) ?? 0) + 1);
      this.syncAgentFor(tab, url);
      const hadTranslationState = tab.translation !== 'idle' || tab.pageLanguage !== null;
      this.translation.reset(tab);
      if (tab.blockedPopups.length === 0 && !hadTranslationState) return;
      tab.blockedPopups = [];
      this.changed();
    });
  }

  private listenForLoads(tab: Tab, view: WebContentsView, listen: Listen, disposers: (() => void)[]): void {
    const contents = view.webContents;
    listen('will-redirect', (event) => {
      if (!event.isMainFrame) return;
      if (this.routeAppNavigation(tab, event.url)) {
        event.preventDefault();
        return;
      }
      if (this.keepsPinnedHome(tab, event.url)) {
        event.preventDefault();
        this.leavePinned(tab, event.url);
        return;
      }
      if (!this.options.upgradeHttp(event.url)) return;
      event.preventDefault();
      const http = event.url;
      void this.options.confirmHttpRedirect(http, contents).then((follow) => {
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
      tab.upgrade = null;
      const title = contents.getTitle();
      if (title && title !== tab.title) tab.title = title;
      if (newVisit) tab.visitId = tab.isPrivate ? null : this.options.onVisit(tab.url, tab.url);
      this.changed(true);
    };
    const onDebuggerDetach = () => {
      if (tab.view !== view || !needsDebugger(tab) || contents.isDestroyed()) return;
      tab.emulation = null;
      tab.overrides = NO_OVERRIDES;
      tab.agent = null;
      this.placement.place(tab, view);
      this.changed();
    };
    contents.debugger.on('detach', onDebuggerDetach);
    disposers.push(() => contents.debugger.off('detach', onDebuggerDetach));
    const onDebuggerMessage = (_event: Electron.Event, method: string, params: unknown) => {
      tab.agent?.handle(method, params);
      if (method !== 'Fetch.requestPaused' || contents.isDestroyed()) return;
      const paused = params as PausedRequest;
      answerPausedRequest(contents, rulesFor(tab, this.options.requestRules()), paused, this.traceHeaders(tab, paused));
    };
    contents.debugger.on('message', onDebuggerMessage);
    disposers.push(() => contents.debugger.off('message', onDebuggerMessage));
    listen('did-redirect-navigation', ({ url, isMainFrame }) => {
      if (isMainFrame) this.syncAgentFor(tab, url);
    });
    listen('did-navigate', () => {
      updateUrl(true);
      this.syncAgentFor(tab, tab.url);
      tab.agent?.timeline.navigation(tab.url);
    });
    let failure: string | null = null;
    listen('did-fail-load', (_event, code, name, url, isMainFrame) => {
      if (!isMainFrame || code === ERR_ABORTED) return;
      const upgrade = tab.upgrade;
      const threat = code === -20 ? this.options.threatGuard?.warning(contents, url) : null;
      if (threat) {
        failure = errorPageScript(
          this.options.pageTheme,
          code,
          'CERT Polska',
          url,
          `${PROCEED_THREAT_URL}${threat.token}`,
          false,
          { title: t('threats.pageTitle'), message: t('threats.pageMessage', { host: new URL(url).hostname }) },
        );
      } else if (upgrade && withoutHash(url) === withoutHash(upgrade.https)) {
        const token = this.options.httpsOnlyWarning(upgrade.https, upgrade.http);
        failure = errorPageScript(this.options.pageTheme, code, name, url, `${PROCEED_HTTP_URL}${token}`, true);
      } else {
        const token = isCertificateError(code) ? this.options.certificateToken(url) : null;
        failure = errorPageScript(this.options.pageTheme, code, name, url, token ? `${PROCEED_URL}${token}` : null);
      }
      tab.url = url;
      tab.failed = true;
      tab.visitId = null;
      this.changed(true);
    });
    listen('did-finish-load', () => {
      this.samplePageColor(tab, view);
      this.translation.detectLanguage(tab, contents);
      if (!failure) return;
      const script = failure;
      failure = null;
      void contents.executeJavaScript(script).catch(() => {});
    });
    listen('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) updateUrl(!isSameVisit(tab.url, url));
      if (isMainFrame) this.samplePageColor(tab, view);
    });
    listen('render-process-gone', () => {
      tab.history = captureHistory(tab);
      setImmediate(() => {
        if (tab.view !== view || this.find(tab.id) !== tab) return;
        this.destroyView(tab);
        this.changed(true);
      });
    });
  }

  private runInternalNavigation(tab: Tab, contents: WebContents, navigation: InternalNavigation): void {
    switch (navigation.type) {
      case 'proceed-threat': {
        const url = this.options.threatGuard?.proceed(contents, navigation.token, contents.getURL());
        if (url) void contents.loadURL(url);
        return;
      }
      case 'proceed-http': {
        const http = this.options.onProceedHttp(navigation.token, contents.getURL());
        if (!http) return;
        tab.upgrade = null;
        void contents.loadURL(http);
        return;
      }
      case 'proceed-certificate':
        if (this.options.onCertificateProceed(navigation.token, contents.getURL())) contents.reload();
        return;
      case 'page-command':
        this.options.onPageCommand(navigation.page, navigation.name, navigation.params, contents);
        return;
      case 'history-delete':
        this.options.onHistoryDelete(navigation.id);
        contents.reload();
        return;
      case 'archive-restore':
        this.reopenClosed(navigation.id);
        contents.reload();
        return;
      case 'history-clear':
        this.options.onHistoryClear();
        void contents.loadURL(HISTORY_URL);
        return;
      case 'new-tab-search':
        this.options.onNewTabSearch(navigation.query, navigation.engine);
        return;
      case 'new-tab-repo':
        this.options.onRepoPrompt(navigation.action);
        if (navigation.action === 'star') void contents.loadURL(REPO_URL);
        else contents.reload();
        return;
      case 'new-tab-update':
        this.options.onUpdateCard(navigation.action);
        if (navigation.action === 'close') contents.reload();
        return;
      case 'new-tab-default-browser':
        void this.options.onDefaultBrowserCard(navigation.action).then(() => {
          if (!contents.isDestroyed()) contents.reload();
        });
        return;
    }
  }

  private destroyView(tab: Tab): void {
    this.freezer.cancel(tab);
    const view = tab.view;
    if (!view) return;
    this.shown = this.shown.filter((item) => item !== tab);
    if (this.fullScreenId === tab.id) this.fullScreenId = null;
    if (this.media?.tabId === tab.id) this.media = null;
    tab.detachListeners?.();
    tab.detachListeners = null;
    this.options.onHtmlFullScreenChange(tab.id, false);
    tab.view = null;
    tab.loading = false;
    tab.loadingSince = null;
    tab.frozen = false;
    tab.playingMedia = 0;
    tab.soundAt = 0;
    tab.pip = false;
    tab.overrides = NO_OVERRIDES;
    tab.agent = null;
    this.translation.reset(tab);
    this.options.window.contentView.removeChildView(view);
    const tools = tab.devTools;
    tab.devTools = null;
    tab.devToolsShown = false;
    if (tools) {
      this.options.window.contentView.removeChildView(tools);
      const toolsContents = tools.webContents as WebContents | undefined;
      if (toolsContents && !toolsContents.isDestroyed()) toolsContents.close();
    }
    const contents = view.webContents as WebContents | undefined;
    if (contents && !contents.isDestroyed()) contents.close();
  }

  private snapshot(tab: Tab): TabSnapshot {
    const history = liveContents(tab)?.navigationHistory;
    return {
      id: tab.id,
      title: tab.title,
      url: tab.url,
      faviconUrl: tab.faviconUrl,
      pageColor: tab.pageColor,
      live: tab.view !== null,
      frozen: tab.frozen,
      loading: tab.loading,
      loadingSince: tab.loadingSince,
      pinned: tab.pinnedUrl !== null,
      group: tab.group,
      isPrivate: tab.isPrivate,
      developer: tab.developer,
      bookmarked: this.options.isBookmarked(tab.url),
      dark: tab.isPrivate || tab.developer || !/^https?:/.test(tab.url) ? undefined : this.options.siteDark?.(tab.url),
      security: tab.failed ? 'local' : securityState(tab.url, this.options.hasCertificateException(tab.url)),
      blockedPopups: tab.blockedPopups.length,
      prompt: this.options.sitePrompt?.(liveContents(tab)) ?? null,
      overrides: tab.overrides,
      translation: { status: tab.translation, available: this.translation.available(tab) },
      autoReloadSeconds: tab.autoReload?.seconds ?? null,
      audible: liveContents(tab)?.isCurrentlyAudible() ?? false,
      muted: tab.muted,
      unread: tab.view !== null && (tab.unread ?? 0) > 0,
      canGoBack: history?.canGoBack() ?? false,
      canGoForward: history?.canGoForward() ?? false,
      agentObserved: tab.agent !== null,
      agentReadAt: tab.agentReadAt,
      agentEpisode: episodePreview(tab.agent?.timeline.latestEpisode ?? null),
      agentRules: tab.agent?.rules.length ?? 0,
    };
  }

  private active(): Tab | undefined {
    return this.activeId ? this.find(this.activeId) : undefined;
  }

  private routeAppNavigation(tab: Tab | null, url: string): boolean {
    if (!this.options.webAppScope || tab?.openerId || webAppContains(this.options.webAppScope, url)) return false;
    this.options.onAppExternal?.(url);
    return true;
  }

  private find(id: TabId): Tab | undefined {
    return this.tabs.find((tab) => tab.id === id);
  }

  private indexOf(id: TabId): number {
    return this.tabs.findIndex((tab) => tab.id === id);
  }

  private changed(persist: PersistChange = false): void {
    this.options.onChange(persist);
  }
}

function isSameOrigin(url: string, pageUrl: string): boolean {
  try {
    return new URL(url).origin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}

function isDevelopmentUrl(url: string): boolean {
  try {
    return isDevelopmentHost(new URL(url).hostname);
  } catch {
    return false;
  }
}
