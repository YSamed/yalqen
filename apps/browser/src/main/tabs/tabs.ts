import { randomUUID } from 'node:crypto';
import {
  WebContentsView,
  type HandlerDetails,
  type Rectangle,
  type Session,
  type WebContents,
  type WebPreferences,
  type WindowOpenHandlerResponse,
} from 'electron';
import {
  BOOKMARKS_URL,
  DOWNLOADS_URL,
  HISTORY_URL,
  ARCHIVE_URL,
  NEW_TAB_URL,
  PageChannel,
  type BrowserState,
  type DeviceId,
  type PageOverrides,
  type RequestRule,
  type TabId,
  type TabSnapshot,
} from '../../shared/types.js';
import { withoutHash } from '../address-bar/url.js';
import type { PreviewTab } from './previews.js';
import { canViewSource } from '../devtools/page-export.js';
import { NO_OVERRIDES } from '../devtools/page-overrides.js';
import type { StorageUsage } from '../privacy/site-data.js';
import { AutoReloader } from './auto-reload.js';
import type { DiscardCandidate } from './memory-saver.js';
import { PagePlacement, type PaneSlot } from './page-placement.js';
import type { OpenedBy, OrganizeGroup, OrganizeMotion } from '../../shared/tab-organize.js';
import { CoUse } from './co-use.js';
import type { PersistChange, SavedTab, SavedWindow } from './persistence.js';
import { captureHistory, createTab, liveContents, type Tab } from './tab.js';
import { createPageView } from './page-view.js';
import {
  answerWindowOpen,
  attachTabListeners,
  tryFocusSearch,
  type Listen,
  type TabListenerContext,
} from './tab-listeners.js';
import type { MirrorChange, MirrorState } from './shared-tabs.js';
import { TabFreezer } from './tab-freezer.js';
import { needsDebugger } from './tab-overrides.js';
import { hostOf, isDevelopmentUrl } from '../../shared/hosts.js';
import type { PageText } from '../agent-bridge/page-text.js';
import { cycleRecentTabs, tabForShortcut, tabListOrder, type TabCycle } from './tab-shortcuts.js';
import { READING_LIST_URL } from '../../shared/reading-list.js';
import type { MediaInfo, MediaSkip } from '../../shared/sidebar-widgets.js';
import { groupAncestors, type TabGroup } from '../../shared/tab-groups.js';
import { WORKSPACES_URL } from '../../shared/workspaces.js';
import { BOOSTS_URL, DARK_BACKGROUND } from '../../shared/boosts.js';
import { EASELS_URL } from '../../shared/easels.js';
import { boostOrigin } from '../library/boosts.js';
import { webAppContains } from '../../shared/web-apps.js';
import type { BulkCloseMode } from './bulk-tabs.js';
import { selectTabIds, moveTabSelection, type TabSelectionMode } from '../../shared/tab-selection.js';
import { TabTranslation } from './tab-translation.js';
import { certificateChainFor, type CertificateDetails } from '../privacy/certificate-details.js';
import { stepZoom } from './zoom.js';
import { modeFlags, modeOf, type TabMode } from '../../shared/tab-modes.js';
import { tabForBookmark } from '../../shared/bookmarks-panel.js';
import type { TabManagerOptions, UnresponsivePage } from './tab-manager-options.js';
import { TabFolders } from './tab-folders.js';
import { TabMedia } from './tab-media.js';
import { PageColorSampler } from './page-color-sampler.js';
import { PagePicker, type PageReader, type PagePick, type PickOutcome } from './page-picker.js';
import { approveExtensionReload } from './extension-reload.js';
import { TabDevTools } from './tab-devtools.js';
import { tabSnapshot } from './tab-snapshot.js';
import { TabSplits } from './tab-splits.js';
import { TabSessions } from './tab-sessions.js';
import { TabClosing, confirmTabClose, type CloseApproval } from './tab-closing.js';
import { TabEmulation } from './tab-emulation.js';
import { TabPageReads } from './tab-page-reads.js';
import { TabObservation } from './tab-observation.js';
import { TabInactivity } from './tab-inactivity.js';
import { TabPins } from './tab-pins.js';
import { TabMirroring } from './tab-mirroring.js';
import { TabExtensionControl } from './tab-extension-control.js';

export type DetachedTab = Tab;

export { DARK_START_ARG, createPageView } from './page-view.js';
export { focusNewTabSearch } from './tab-listeners.js';

export { MAX_SPLIT_PANES, type SplitSide } from './tab-splits.js';
export type { CloseApproval } from './tab-closing.js';
export type { PageReader, PagePick } from './page-picker.js';
export type { UnresponsivePage } from './tab-manager-options.js';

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
  private readonly sessions: TabSessions;
  private readonly placement = new PagePlacement((tab) => this.slotOf(tab));
  private readonly colors = new PageColorSampler(
    () => this.placement.bounds.width,
    () => this.changed('lazy'),
  );
  private readonly panes: TabSplits;
  private shown: Tab[] = [];
  private readonly autoReloader = new AutoReloader(() => this.tabs);
  private readonly freezer: TabFreezer;
  private readonly translation: TabTranslation;
  private readonly picker = new PagePicker(() => this.active());
  private readonly devTools: TabDevTools;
  private readonly closing = new Set<TabId>();
  private readonly tabClosing: TabClosing;
  private readonly playback = new TabMedia({
    find: (id) => this.find(id),
    unfreeze: (tab) => this.freezer.unfreeze(tab),
    pictureInPicture: () => this.options.pictureInPicture?.() ?? false,
    changed: () => this.changed(),
  });
  private readonly navigations = new WeakMap<Tab, number>();
  private selected = new Set<TabId>();
  private selectionAnchor: TabId | null = null;
  private listeners: TabListenerContext | null = null;
  private readonly coUse = new CoUse();
  private shownSince = 0;
  private readonly folders = new TabFolders({
    tabs: this.tabs,
    space: () => this.space,
    here: () => this.here,
    selected: () => this.selected,
    favorites: () => this.favoriteTabs.values(),
    together: (a, b) => this.coUse.weight(a, b),
    find: (id) => this.find(id),
    changed: () => this.changed(true),
  });
  private readonly emulation: TabEmulation;
  private readonly reads: TabPageReads;
  private readonly observation: TabObservation;
  private readonly inactivity: TabInactivity;
  private readonly pins: TabPins;
  private readonly mirroring: TabMirroring;
  private readonly extensions: TabExtensionControl;

  constructor(private readonly options: TabManagerOptions) {
    this.freezer = new TabFreezer({
      enabled: () => options.freezeBackground(),
      isActive: (tab) => this.isVisible(tab),
      keepsAwake: (tab) => this.inactivity.keepsAwake(tab),
      hasLiveChild: (tab) => this.tabs.some((item) => item.openerId === tab.id && item.view),
      needsDebugger,
      changed: () => this.changed(),
    });
    this.translation = new TabTranslation({
      settings: () => options.translation(),
      changed: () => this.changed(),
    });
    this.devTools = new TabDevTools({
      window: options.window,
      placement: this.placement,
      shown: () => this.shown,
      maybeFreeze: (tab) => this.freezer.maybeFreeze(tab),
      changed: () => this.changed(),
    });

    const views = {
      find: (id: TabId) => this.find(id),
      listOrder: () => this.listOrder(),
      showVisible: () => this.showVisible(),
      changed: (persist: PersistChange = false) => this.changed(persist),
    };
    const lifecycle = {
      ...views,
      tabs: this.tabs,
      openedPinned: this.openedPinned,
      createRecord: (saved: Partial<SavedTab> & { url: string }) => this.createRecord(saved),
      destroyView: (tab: Tab) => this.destroyView(tab),
      clearActive: () => {
        this.activeId = null;
      },
    };
    this.panes = new TabSplits(this, {
      ...views,
      focusSearch: (id) => this.searchFocusPending.set(id, 'loading'),
      clearSelection: () => this.selected.clear(),
      bounds: () => this.placement.bounds,
      relayout: () => {
        for (const tab of this.shown) if (tab.view) void this.placement.place(tab, tab.view, true);
      },
    });
    this.tabClosing = new TabClosing(this, options, {
      ...lifecycle,
      closing: this.closing,
      navigations: this.navigations,
      coUse: this.coUse,
      autoReloader: this.autoReloader,
      freezer: this.freezer,
      selected: () => this.selected,
      selectionOrder: () => this.selectionOrder(),
      deselect: (id) => {
        this.selected.delete(id);
        if (this.selectionAnchor === id) this.selectionAnchor = null;
      },
      leaveSplit: (id) => this.panes.leaveSplit(id),
      confirmClose: (tab, ask) => this.confirmClose(tab, ask),
      unloadPinned: (tab, url, next) => this.pins.unloadPinned(tab, url, next),
      reanchorOpenedPinned: (id) => this.pins.reanchorOpenedPinned(id),
      insertAfterActive: (tab) => this.insertAfterActive(tab),
      endMode: (mode) => this.endMode(mode),
    });
    this.sessions = new TabSessions(this, options, this.panes, {
      ...lifecycle,
      folders: this.folders,
      resetSelection: () => {
        this.selected.clear();
        this.selectionAnchor = null;
      },
      closeTabs: (tabs) => this.tabClosing.closeTabs(tabs),
      isVisible: (tab) => this.isVisible(tab),
    });

    const pages = {
      tabs: this.tabs,
      find: views.find,
      changed: views.changed,
      active: () => this.active(),
    };
    this.emulation = new TabEmulation(options, { ...pages, placement: this.placement });
    this.reads = new TabPageReads({ ...pages, activeContents: () => this.activeContents(), freezer: this.freezer });
    this.observation = new TabObservation(options, {
      ...pages,
      activate: (id) => this.activate(id),
      applyOverrides: (tab, contents) => this.emulation.applyOverrides(tab, contents),
    });
    this.inactivity = new TabInactivity(options, {
      ...pages,
      freezer: this.freezer,
      isVisible: (tab) => this.isVisible(tab),
      destroyView: lifecycle.destroyView,
      closeApproved: (id) => this.closeApproved(id),
    });
    this.pins = new TabPins(this, options, {
      ...pages,
      openedPinned: this.openedPinned,
      favoriteTabs: this.favoriteTabs,
      here: () => this.here,
      freezer: this.freezer,
      dropForeignView: (tab) => this.sessions.dropForeignView(tab),
      destroyView: lifecycle.destroyView,
      showVisible: views.showVisible,
    });
    this.mirroring = new TabMirroring({
      tabs: this.tabs,
      openedPinned: this.openedPinned,
      favoriteTabs: this.favoriteTabs,
      folders: this.folders,
      sessions: this.sessions,
      isVisible: (tab) => this.isVisible(tab),
      createRecord: lifecycle.createRecord,
      leaveSplit: (id) => this.panes.leaveSplit(id),
      listNeighbor: (id) => this.tabClosing.listNeighbor(id),
      dropMirrored: (tab) => this.dropMirrored(tab),
    });
    this.extensions = new TabExtensionControl(this, { ...pages, here: () => this.here, folders: this.folders });
  }

  get activeTabId(): TabId | null {
    return this.activeId;
  }

  get activeUrl(): string {
    return this.active()?.url ?? NEW_TAB_URL;
  }

  get activePageFullScreen(): boolean {
    return this.active()?.fullScreen ?? false;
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

  private get groupParents(): Map<string, string> {
    return this.folders.liveParents();
  }

  get activeSpaceId(): string {
    return this.space;
  }

  private get space(): string {
    return this.sessions.activeSpaceId;
  }

  switchSpace(id: string): void {
    this.sessions.switchSpace(id);
  }

  switchSpaceByIndex(index: number): void {
    this.sessions.switchSpaceByIndex(index);
  }

  syncSpaces(): void {
    this.sessions.syncSpaces();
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

  state(): Pick<
    BrowserState,
    | 'tabs'
    | 'listOrder'
    | 'organizableTabs'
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
      organizableTabs: this.folders.organizeCandidates().length,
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

  private snapshot(tab: Tab): TabSnapshot {
    return tabSnapshot(tab, this.options, this.translation);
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
    this.emulation.toggleEmulation(deviceId);
  }

  toggleResponsive(): void {
    this.emulation.toggleResponsive();
  }

  selectDevice(deviceId: DeviceId): void {
    this.emulation.selectDevice(deviceId);
  }

  rotateDevice(): void {
    this.emulation.rotateDevice();
  }

  resizeDevice(size: { width: number; height: number }): void {
    this.emulation.resizeDevice(size);
  }

  setDeviceScaleFactor(scaleFactor: number): void {
    this.emulation.setDeviceScaleFactor(scaleFactor);
  }

  open(
    url = NEW_TAB_URL,
    {
      activate = true,
      isPrivate,
      developer,
      space = this.space,
      openedBy = null,
    }: {
      activate?: boolean;
      isPrivate?: boolean;
      developer?: boolean;
      space?: string;
      openedBy?: OpenedBy | null;
    } = {},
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
    tab.space = this.sessions.spaceIds().includes(space) ? space : this.space;
    tab.group = tab.space === this.space ? (this.active()?.group ?? null) : null;
    tab.openedBy = openedBy;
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
    if (!this.sessions.spaceIds().includes(next.space)) this.sessions.moveToMainSpace(next);
    this.sessions.enterSpace(next.space);
    if (next.group) this.folders.expandGroup(next.group);
    this.selected.clear();
    this.selectionAnchor = id;

    const previous = this.active();
    if (previous && previous !== next) this.searchFocusPending.delete(previous.id);
    if (previous && previous !== next && !previous.isPrivate && !next.isPrivate) {
      this.coUse.switched(previous.id, next.id, Date.now() - this.shownSince);
    }
    if (previous !== next) this.shownSince = Date.now();
    if (next.view && next.pageColor === null) this.colors.samplePageColor(next, next.view);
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
    this.playback.switchPip(previous, next);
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

  private get splits(): TabId[][] {
    return this.panes.splits;
  }

  private get splitWeights(): WeakMap<TabId[], number[]> {
    return this.panes.splitWeights;
  }

  get splitTabIds(): TabId[] {
    return this.splits.flat();
  }

  isShown(id: TabId): boolean {
    return this.shown.some((tab) => tab.id === id);
  }

  get canSplitActive(): boolean {
    return this.panes.canSplitActive;
  }

  canSplitWithActive(id: TabId): boolean {
    return this.panes.canSplitWithActive(id);
  }

  splitWithActive(id: TabId, side: unknown = 'right'): void {
    this.panes.splitWithActive(id, side);
  }

  splitInto(id: TabId, target: TabId): void {
    this.panes.splitInto(id, target);
  }

  splitWithNewTab(): void {
    this.panes.splitWithNewTab();
  }

  previewSplit(id: TabId | null, side: unknown): void {
    this.panes.previewSplit(id, side);
  }

  splitSelected(): void {
    this.split(this.selectedTabIds);
  }

  split(ids: readonly TabId[], keepOrder = false): void {
    this.panes.split(ids, keepOrder);
  }

  unsplit(id: TabId): void {
    this.panes.unsplit(id);
  }

  splitOf(id: TabId | null): TabId[] | undefined {
    return this.panes.splitOf(id);
  }

  private visibleIds(): TabId[] {
    return this.panes.visibleIds();
  }

  private isVisible(tab: Tab): boolean {
    return this.visibleIds().includes(tab.id);
  }

  private slotOf(tab: Tab): PaneSlot | null {
    return this.panes.slotOf(tab);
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
    this.tabClosing.close(id);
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
    return tabListOrder(this.here, this.openedPinned, this.groupParents);
  }

  groupView(): TabGroup[] {
    return this.folders.groupView();
  }

  setTabGroup(id: TabId, value: unknown): boolean {
    return this.folders.setTabGroup(id, value);
  }

  newGroupName(base: string, taken?: Set<string>): string {
    return this.folders.newGroupName(base, taken);
  }

  organizeSuggestions(fallbackName: string): (OrganizeGroup & { name: string })[] {
    return this.folders.organizeSuggestions(fallbackName);
  }

  applyOrganize(
    groups: readonly Pick<OrganizeGroup, 'name' | 'tabIds' | 'reason'>[],
    announce?: (motion: OrganizeMotion) => void,
  ): number {
    return this.folders.applyOrganize(groups, announce);
  }

  faviconsOf(ids: TabId[]): string[] {
    return ids.flatMap((id) => this.find(id)?.faviconUrl ?? []);
  }

  get canUndoOrganize(): boolean {
    return this.folders.canUndoOrganize;
  }

  undoOrganize(announce?: (motion: OrganizeMotion) => void): boolean {
    return this.folders.undoOrganize(announce);
  }

  groupTargets(name: string): string[] {
    return this.folders.groupTargets(name);
  }

  moveGroup(value: unknown, parentValue: unknown): boolean {
    return this.folders.moveGroup(value, parentValue);
  }

  reorderGroup(value: unknown, targetValue: unknown, after: unknown): boolean {
    return this.folders.reorderGroup(value, targetValue, after);
  }

  renameGroup(value: unknown, nextValue: unknown): boolean {
    return this.folders.renameGroup(value, nextValue);
  }

  toggleGroup(value: unknown): void {
    this.folders.toggleGroup(value);
  }

  removeGroup(value: unknown): void {
    this.folders.removeGroup(value);
  }

  discardSelected(): void {
    for (const id of this.selectedTabIds) this.discard(id);
  }

  toggleSelectedPin(): void {
    const selected = this.tabs.filter((tab) => this.selected.has(tab.id));
    const pin = !selected.every((tab) => tab.pinnedUrl);
    for (const tab of selected) {
      if (!!tab.pinnedUrl !== pin && (tab.pinnedUrl || (!tab.isPrivate && /^https?:/.test(tab.url))))
        this.togglePin(tab.id);
    }
  }

  closeSelected(): Promise<boolean> {
    return this.tabClosing.closeSelected();
  }

  cleanTabs(): Promise<boolean> {
    return this.tabClosing.cleanTabs();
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

  canCloseRelated(id: TabId, mode: BulkCloseMode): boolean {
    return this.tabClosing.canCloseRelated(id, mode);
  }

  closeRelated(id: TabId, mode: BulkCloseMode): Promise<boolean> {
    return this.tabClosing.closeRelated(id, mode);
  }

  confirmCloseAll(unresponsive: UnresponsivePage | undefined = undefined): Promise<CloseApproval | null> {
    return this.tabClosing.confirmCloseAll(unresponsive);
  }

  private confirmClose(tab: Tab, unresponsive?: UnresponsivePage): Promise<boolean> {
    return confirmTabClose(this.freezer, tab, unresponsive);
  }

  private closeApproved(id: TabId): void {
    this.tabClosing.closeApproved(id);
  }

  reopenClosed(id?: string): void {
    this.tabClosing.reopenClosed(id);
  }

  toggleMedia(id: TabId): void {
    this.playback.toggleMedia(id);
  }

  seekMedia(id: TabId, seconds: number): void {
    this.playback.seekMedia(id, seconds);
  }

  skipMedia(id: TabId, direction: MediaSkip): void {
    this.playback.skipMedia(id, direction);
  }

  mediaState(): MediaInfo | null {
    return this.playback.mediaState();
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
    return this.inactivity.discard(id);
  }

  discardCandidates(): (DiscardCandidate & { id: TabId })[] {
    return this.inactivity.discardCandidates();
  }

  discardInactive(now: number, afterMinutes: number): number {
    return this.inactivity.discardInactive(now, afterMinutes);
  }

  archiveInactive(now: number, hours: number): number {
    return this.inactivity.archiveInactive(now, hours);
  }

  togglePin(id: TabId): void {
    this.pins.togglePin(id);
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
    if (this.pins.keepsPinnedHome(tab, url)) {
      this.pins.openFromPinned(tab, url);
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

  restoreViewport(tabId: TabId, contents: WebContents): Promise<void> {
    return this.emulation.restoreViewport(tabId, contents);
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
    this.pins.openOrActivate(url);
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

  approveExtensionReload(contents: WebContents): Promise<{ current(): boolean; reload(): Promise<boolean> } | null> {
    return approveExtensionReload(
      {
        tabs: this.tabs,
        navigations: this.navigations,
        freezer: this.freezer,
        confirmClose: (tab) => this.confirmClose(tab),
      },
      contents,
    );
  }

  reloadIgnoringCache(): void {
    liveContents(this.active())?.reloadIgnoringCache();
  }

  activeOverrides(): PageOverrides {
    return this.emulation.activeOverrides();
  }

  updateOverrides(patch: Partial<PageOverrides>): void {
    this.emulation.updateOverrides(patch);
  }

  previewTab(id: TabId | null, url: string): PreviewTab | null {
    return this.reads.previewTab(id, url);
  }

  readForPreview(contents: WebContents, code: string): Promise<unknown> {
    return this.reads.readForPreview(contents, code);
  }

  pageText(id: TabId, timeoutMs = 2000): Promise<PageText | null> {
    return this.reads.pageText(id, timeoutMs);
  }

  measureActiveStorage(timeoutMs = 500): Promise<StorageUsage | null> {
    return this.reads.measureActiveStorage(timeoutMs);
  }

  refreshRequestRules(): void {
    this.emulation.refreshRequestRules();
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

  warmSelectionTranslation(): void {
    this.translation.warmSelection();
  }

  setAutoReload(seconds: number | null): void {
    const tab = this.active();
    if (!tab) return;
    tab.autoReload = seconds ? { seconds, dueAt: Date.now() + seconds * 1000 } : null;
    this.freezer.unfreeze(tab);
    this.autoReloader.sync();
    this.changed();
  }

  captureActive(fullPage: boolean): Promise<{ png: Buffer; title: string; url: string } | null> {
    return this.reads.captureActive(fullPage);
  }

  stop(): void {
    liveContents(this.active())?.stop();
  }

  syncAgent(): void {
    this.observation.syncAgent();
  }

  observedTabs(): Tab[] {
    return this.observation.observedTabs();
  }

  observedTab(id: TabId): { tab: Tab; contents: WebContents } | null {
    return this.observation.observedTab(id);
  }

  get isPicking(): boolean {
    return this.picker.isPicking;
  }

  cancelPicking(): void {
    this.picker.cancelPicking();
  }

  pickElement(agentOn: boolean): Promise<PickOutcome> {
    return this.picker.pickElement(agentOn);
  }

  pickPage<T>(read: PageReader<T>): Promise<PagePick<T>> {
    return this.picker.pickPage(read);
  }

  highlightSelection(selectionId: string): Promise<boolean> {
    return this.observation.highlightSelection(selectionId);
  }

  setAgentRules(id: TabId, rules: RequestRule[]): Promise<void> {
    return this.observation.setAgentRules(id, rules);
  }

  agentPlaywrightTest(episodeId: string): string | null {
    return this.observation.agentPlaywrightTest(episodeId);
  }

  markAgentRead(id: TabId): void {
    this.observation.markAgentRead(id);
  }

  reloadTab(id: TabId, ignoreCache: boolean): void {
    const tab = this.find(id);
    const contents = liveContents(tab);
    if (!tab || !contents) return;
    this.freezer.unfreeze(tab);
    if (ignoreCache) contents.reloadIgnoringCache();
    else contents.reload();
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
    this.inactivity.applyFreezeSetting();
  }

  toggleDevTools(): void {
    const tab = this.active();
    if (tab?.devToolsShown) this.closeDevTools(tab);
    else this.openDevTools(tab);
  }

  openDevTools(tab = this.active()): void {
    this.devTools.open(tab);
  }

  closeDevTools(tab: Tab | undefined = this.active()): void {
    this.devTools.close(tab);
  }

  inspect(contents: WebContents, x: number, y: number): void {
    const tab = this.tabs.find((item) => item.view?.webContents === contents);
    if (tab) this.openDevTools(tab);
    contents.inspectElement(x, y);
  }

  resizeSplit(index: number, x: number): void {
    this.panes.resizeSplit(index, x);
  }

  resizeDevTools(position: number): void {
    this.devTools.resize(this.active(), position);
  }

  get devToolsDivider(): ReturnType<PagePlacement['devToolsDivider']> {
    const tab = this.active();
    return tab && this.isVisible(tab) ? this.placement.devToolsDivider(tab) : null;
  }

  selectByIndex(index: number): void {
    const parents = this.groupParents;
    const shown = (tab: Tab) =>
      !tab.group ||
      ![tab.group, ...groupAncestors(parents, tab.group)].some((name) => this.folders.collapsedGroups.has(name));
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
    this.sessions.restore(session, url, space);
  }

  importIntoSpace(saved: SavedWindow, space: string, keepLinks = false): void {
    this.sessions.importIntoSpace(saved, space, keepLinks);
  }

  replacePins(saved: SavedWindow, space: string): void {
    this.sessions.replacePins(saved, space);
  }

  mirrorState(): MirrorState {
    return this.mirroring.mirrorState();
  }

  activityOf(link: string): number | null {
    return this.mirroring.activityOf(link);
  }

  applyMirror(change: MirrorChange): void {
    const visible = this.visibleIds().join();
    const result = this.mirroring.applyMirror(change, this.activeId);
    if (!result) return;
    const { next } = result;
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

  private dropMirrored(tab: Tab): void {
    this.panes.leaveSplit(tab.id);
    this.pins.reanchorOpenedPinned(tab.id);
    this.openedPinned.delete(tab.id);
    this.selected.delete(tab.id);
    if (this.selectionAnchor === tab.id) this.selectionAnchor = null;
    tab.fullScreen = false;
    this.sessions.forgetActive(tab);
    this.shown = this.shown.filter((item) => item !== tab);
    this.destroyView(tab);
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    this.endMode(modeOf(tab));
  }

  toSavedWindow(only?: string): SavedWindow {
    return this.sessions.toSavedWindow(only);
  }

  hasContents(contents: WebContents): boolean {
    return this.extensions.hasContents(contents);
  }

  openContents(url: string | null, activate: boolean): WebContents | null {
    return this.extensions.openContents(url, activate);
  }

  closeContents(contents: WebContents): boolean {
    return this.extensions.closeContents(contents);
  }

  isActiveContents(contents: WebContents): boolean {
    return this.extensions.isActiveContents(contents);
  }

  extensionControl(contents: WebContents) {
    return this.extensions.extensionControl(contents);
  }

  extensionGroups() {
    return this.extensions.extensionGroups();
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
    if (tab && !switchesMode && this.pins.peeksLinks(tab)) this.options.onPeek(url, tab.isPrivate, tab.developer);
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
    return this.sessions.activeSession();
  }

  tabSession(id: TabId): Session | null {
    return this.sessions.tabSession(id);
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

  // Title and live page of a tab, for the picture shown while it is dragged out of the window.
  pictureOf(id: TabId): { title: string; contents: WebContents | null } | null {
    const tab = this.tabs[this.indexOf(id)];
    return tab ? { title: tab.title, contents: liveContents(tab) } : null;
  }

  detach(id: TabId): DetachedTab | null {
    const index = this.indexOf(id);
    const tab = this.tabs[index];
    if (!tab || this.tabs.length < 2) return null;
    const position = this.here.indexOf(tab);
    const partner = this.panes.leaveSplit(id);
    this.shown = this.shown.filter((item) => item !== tab);
    tab.fullScreen = false;
    this.selected.delete(id);
    if (this.selectionAnchor === id) this.selectionAnchor = null;
    this.pins.reanchorOpenedPinned(id);
    this.openedPinned.delete(id);
    this.tabs.splice(index, 1);
    this.freezer.unfreeze(tab);
    tab.detachListeners?.();
    tab.detachListeners = null;
    if (tab.view) this.options.window.contentView.removeChildView(tab.view);
    if (tab.devTools) this.options.window.contentView.removeChildView(tab.devTools);
    this.options.onHtmlFullScreenChange();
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
    this.sessions.dropForeignView(tab);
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
      this.sessions.sessionFor({ isPrivate, developer, space }),
      this.options.darkStart?.() ?? false,
    );
  }

  adoptView(
    view: WebContentsView,
    page: {
      url: string;
      title: string;
      isPrivate: boolean;
      developer?: boolean;
      interacted: boolean;
      activatedAt?: number;
      edited: boolean;
    },
    openKind: 'child' | 'active' = 'child',
  ): TabId {
    const opener = this.active();
    const tab = this.createRecord({ url: page.url, title: page.title }, page.isPrivate, page.developer ?? false);
    tab.space = this.space;
    tab.openerId = opener?.id ?? null;
    tab.openedBy = opener ? { id: opener.id, kind: openKind } : null;
    tab.group = opener?.group ?? null;
    tab.loading = view.webContents.isLoading();
    tab.loadingSince = tab.loading ? Date.now() : null;
    tab.interacted = page.interacted;
    tab.activatedAt = page.activatedAt ?? 0;
    tab.edited = page.edited;
    tab.visitSpace = tab.space;
    tab.visitId = page.isPrivate ? null : this.options.onVisit(page.url, page.title, tab.space);
    this.insertAfterActive(tab);
    this.mount(tab, view);
    this.sessions.dropForeignView(tab);
    this.activate(tab.id);
    return tab.id;
  }

  answerWindowOpen(id: TabId, details: HandlerDetails): WindowOpenHandlerResponse {
    const tab = this.find(id);
    const contents = tab && liveContents(tab);
    return contents ? answerWindowOpen(this.listenerContext(), tab, contents, details) : { action: 'deny' };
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
    if (tab.devToolsOnLoad) this.devTools.openWhenReady(tab, view);
    this.observation.syncAgentFor(tab, tab.url);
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
    tab.openedBy = { id: opener.id, kind: 'child' };
    if (opener.group && hostOf(opener.url) === hostOf(url)) tab.group = opener.group;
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

  // Pages can repaint without navigating when the theme changes; hidden tabs are sampled again once activated.
  refreshPageColors(): void {
    for (const tab of this.tabs) {
      if (tab.id !== this.activeId) tab.pageColor = null;
      else if (tab.view) this.colors.samplePageColor(tab, tab.view);
    }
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
    attachTabListeners(this.listenerContext(), tab, view, listen, disposers);
  }

  focusPendingSearch(): void {
    const tab = this.active();
    if (tab && this.searchFocusPending.get(tab.id) === 'ready') tryFocusSearch(this.listenerContext(), tab, false);
  }

  private listenerContext(): TabListenerContext {
    if (this.listeners) return this.listeners;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const manager = this;
    this.listeners = {
      active: (...args) => manager.active(...args),
      get activeId() {
        return manager.activeId;
      },
      set activeId(value) {
        manager.activeId = value;
      },
      changed: (...args) => manager.changed(...args),
      close: (...args) => manager.close(...args),
      destroyView: (...args) => manager.destroyView(...args),
      devToolsEnded: (tab) => this.devTools.ended(tab),
      find: (...args) => manager.find(...args),
      get freezer() {
        return manager.freezer;
      },
      pins: this.pins,
      playback: this.playback,
      get navigations() {
        return manager.navigations;
      },
      open: (...args) => manager.open(...args),
      openChild: (...args) => manager.openChild(...args),
      get options() {
        return manager.options;
      },
      pageBackground: (...args) => manager.pageBackground(...args),
      get placement() {
        return manager.placement;
      },
      colors: this.colors,
      routeAppNavigation: (...args) => manager.routeAppNavigation(...args),
      reopenClosed: (id) => this.reopenClosed(id),
      get searchFocusPending() {
        return manager.searchFocusPending;
      },
      get selectionAnchor() {
        return manager.selectionAnchor;
      },
      set selectionAnchor(value) {
        manager.selectionAnchor = value;
      },
      showVisible: (...args) => manager.showVisible(...args),
      get shown() {
        return manager.shown;
      },
      observation: this.observation,
      syncNewTabMarkColor: (...args) => manager.syncNewTabMarkColor(...args),
      get translation() {
        return manager.translation;
      },
      zoomView: (...args) => manager.zoomView(...args),
    };
    return this.listeners;
  }

  private destroyView(tab: Tab): void {
    this.freezer.cancel(tab);
    const view = tab.view;
    if (!view) return;
    this.shown = this.shown.filter((item) => item !== tab);
    tab.fullScreen = false;
    this.playback.forget(tab.id);
    tab.detachListeners?.();
    tab.detachListeners = null;
    this.options.onHtmlFullScreenChange();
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
    this.devTools.destroy(tab);
    const contents = view.webContents as WebContents | undefined;
    if (contents && !contents.isDestroyed()) contents.close();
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
