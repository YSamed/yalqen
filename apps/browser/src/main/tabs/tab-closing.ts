import type { TabId } from '../../shared/types.js';
import type { AutoReloader } from './auto-reload.js';
import type { CoUse } from './co-use.js';
import type { PersistChange, SavedTab } from './persistence.js';
import { liveContents, savedTab, type Tab } from './tab.js';
import { checkBeforeUnload } from './before-unload.js';
import type { TabFreezer } from './tab-freezer.js';
import { bulkCloseTargets, type BulkCloseMode } from './bulk-tabs.js';
import { MAX_CLOSED_TABS } from './closed-tabs.js';
import { modeOf, type TabMode } from '../../shared/tab-modes.js';
import type { TabManagerOptions, UnresponsivePage } from './tab-manager-options.js';
import type { TabManager } from './tabs.js';

export type CloseApproval = () => boolean;

function sameTabs(current: readonly Tab[], targets: readonly Tab[]): boolean {
  return current.length === targets.length && current.every((tab, index) => tab === targets[index]);
}

function askOnce(ask: UnresponsivePage | undefined): UnresponsivePage | undefined {
  let answer: Promise<boolean> | undefined;
  return ask && ((title) => (answer ??= ask(title)));
}

export async function confirmTabClose(
  freezer: Pick<TabFreezer, 'unfreeze' | 'maybeFreeze'>,
  tab: Tab,
  unresponsive?: UnresponsivePage,
): Promise<boolean> {
  const contents = liveContents(tab);
  if (!contents) return true;
  // Without a gesture since its last navigation a page cannot hold the close (see will-prevent-unload),
  // so asking it only costs two page round trips, or 15 s when the page is busy.
  if (!tab.interacted) return true;
  // A frozen page runs no script, so the check waits until the page is active again.
  const frozen = tab.frozen;
  const resumed = freezer.unfreeze(tab);
  if (frozen) await resumed;
  const answer = await checkBeforeUnload(contents);
  freezer.maybeFreeze(tab);
  const allowed = answer ?? (await unresponsive?.(tab.title || tab.url)) ?? false;
  return allowed && (!tab.view || tab.view.webContents === contents);
}

interface CloseHost {
  tabs: Tab[];
  closing: Set<TabId>;
  openedPinned: Map<TabId, TabId | null>;
  navigations: WeakMap<Tab, number>;
  coUse: Pick<CoUse, 'forget'>;
  autoReloader: Pick<AutoReloader, 'sync'>;
  freezer: Pick<TabFreezer, 'maybeFreeze'>;
  find(id: TabId): Tab | undefined;
  selected(): Set<TabId>;
  selectionOrder(): Tab[];
  listOrder(): Tab[];
  clearActive(): void;
  deselect(id: TabId): void;
  leaveSplit(id: TabId): TabId | null;
  confirmClose(tab: Tab, unresponsive?: UnresponsivePage): Promise<boolean>;
  unloadPinned(tab: Tab, url: string, next: TabId | null): void;
  reanchorOpenedPinned(id: TabId): void;
  createRecord(saved: Partial<SavedTab> & { url: string }): Tab;
  insertAfterActive(tab: Tab): void;
  destroyView(tab: Tab): void;
  endMode(mode: TabMode): void;
  showVisible(): void;
  changed(persist: PersistChange): void;
}

export class TabClosing {
  constructor(
    private readonly manager: Pick<
      TabManager,
      'activeTabId' | 'activate' | 'openSearchPage' | 'activeIsPrivate' | 'activeSpaceId' | 'splitOf'
    >,
    private readonly options: Pick<
      TabManagerOptions,
      'closed' | 'confirmUnresponsive' | 'onClosedChanged' | 'onCleaning' | 'closeWhenEmpty' | 'privateWindow'
    >,
    private readonly host: CloseHost,
  ) {}

  // A pinned tab counts as open while it has a row of its own, not while only its tile is there.
  isOpen(tab: Tab): boolean {
    return !tab.unlisted && (!tab.pinnedUrl || this.host.openedPinned.has(tab.id));
  }

  // The window's active tab is gone and no other one can take its place.
  leaveEmpty(): void {
    const elsewhere = this.host.tabs.some((tab) => this.isOpen(tab));
    if (elsewhere || !this.options.closeWhenEmpty?.()) this.manager.openSearchPage();
  }

  private remember(tab: Tab): void {
    if (tab.unlisted) return;
    const { closed } = this.options;
    closed.push({ ...savedTab(tab), closedAt: Date.now() });
    if (closed.length > MAX_CLOSED_TABS) closed.shift();
  }

  close(id: TabId): void {
    const { closing } = this.host;
    const tab = this.host.find(id);
    if (!tab || closing.has(id)) return;
    if (!liveContents(tab)) {
      this.closeApproved(id);
      return;
    }
    closing.add(id);
    void this.host.confirmClose(tab, this.options.confirmUnresponsive).then((allowed) => {
      closing.delete(id);
      if (allowed && this.host.find(id) === tab) this.closeApproved(id);
    });
  }

  async closeSelected(): Promise<boolean> {
    const selectedTabs = () => this.host.selectionOrder().filter((tab) => this.host.selected().has(tab.id));
    const targets = selectedTabs();
    return this.closeGroup(targets, undefined, () => sameTabs(selectedTabs(), targets));
  }

  private cleanableTabs(): Tab[] {
    const visible = this.manager.activeTabId
      ? (this.manager.splitOf(this.manager.activeTabId) ?? [this.manager.activeTabId])
      : [];
    return this.host
      .listOrder()
      .filter(
        (tab) =>
          !tab.pinnedUrl && !tab.isPrivate && !visible.includes(tab.id) && !liveContents(tab)?.isCurrentlyAudible(),
      );
  }

  async cleanTabs(): Promise<boolean> {
    const targets = this.cleanableTabs();
    return this.closeGroup(
      targets,
      undefined,
      () => sameTabs(this.cleanableTabs(), targets),
      () => this.options.onCleaning?.(targets.map((tab) => tab.id)),
    );
  }

  private bulkTargets(id: TabId, mode: BulkCloseMode): Tab[] {
    const ordered = this.host.listOrder();
    const source = this.host.find(id);
    if (source?.pinnedUrl && !ordered.includes(source)) ordered.unshift(source);
    return bulkCloseTargets(ordered, id, mode);
  }

  canCloseRelated(id: TabId, mode: BulkCloseMode): boolean {
    return this.bulkTargets(id, mode).length > 0;
  }

  async closeRelated(id: TabId, mode: BulkCloseMode): Promise<boolean> {
    const source = this.host.find(id);
    const targets = this.bulkTargets(id, mode);
    if (!source) return false;
    return this.closeGroup(targets, id, () => {
      const current = this.bulkTargets(id, mode);
      return this.host.find(id) === source && sameTabs(current, targets);
    });
  }

  private async closeGroup(
    targets: Tab[],
    keepId: TabId | undefined,
    unchanged: () => boolean,
    onApproved?: () => void,
  ): Promise<boolean> {
    const { closing } = this.host;
    if ((keepId && closing.has(keepId)) || !targets.length || targets.some((tab) => closing.has(tab.id))) return false;
    const pagesUnchanged = this.watchClosingPages(targets);
    const unresponsive = askOnce(this.options.confirmUnresponsive);
    if (keepId) closing.add(keepId);
    for (const tab of targets) closing.add(tab.id);
    try {
      for (const tab of targets) if (!(await this.host.confirmClose(tab, unresponsive))) return false;
      if (!unchanged() || !pagesUnchanged()) return false;
      onApproved?.();
      if (targets.some((tab) => tab.id === this.manager.activeTabId)) {
        const retained = keepId
          ? this.host.find(keepId)
          : this.host.listOrder().find((tab) => this.isOpen(tab) && !targets.includes(tab));
        if (retained) this.manager.activate(retained.id);
        else this.host.clearActive();
      }
      for (const tab of targets.toReversed()) this.closeApproved(tab.id);
      if (this.manager.activeTabId === null) this.leaveEmpty();
      return true;
    } finally {
      if (keepId) closing.delete(keepId);
      for (const tab of targets) closing.delete(tab.id);
    }
  }

  private watchClosingPages(tabs: readonly Tab[]): CloseApproval {
    const pages = tabs.map((tab) => {
      const contents = liveContents(tab);
      return { tab, contents, url: contents?.getURL() ?? tab.url, navigation: this.host.navigations.get(tab) ?? 0 };
    });
    // A tab that closed during the check has nothing left to lose. A pinned tab closes by unloading its page.
    return () =>
      pages.every(
        ({ tab, contents, url, navigation }) =>
          !this.host.tabs.includes(tab) ||
          (tab.pinnedUrl !== null && !liveContents(tab)) ||
          (liveContents(tab) === contents &&
            (contents?.getURL() ?? tab.url) === url &&
            (this.host.navigations.get(tab) ?? 0) === navigation),
      );
  }

  // Null means a page refused. An approval that is already false means the pages changed during the check.
  async confirmCloseAll(unresponsive = askOnce(this.options.confirmUnresponsive)): Promise<CloseApproval | null> {
    const tabs = [...this.host.tabs];
    const pagesUnchanged = this.watchClosingPages(tabs);
    for (const tab of tabs) {
      if (!(await this.host.confirmClose(tab, unresponsive))) return null;
    }
    return () => this.host.tabs.every((tab) => tabs.includes(tab)) && pagesUnchanged();
  }

  closeApproved(id: TabId): void {
    const index = this.host.tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    this.host.deselect(id);
    const { pinnedUrl } = this.host.tabs[index];
    const partner = this.host.leaveSplit(id);
    const neighbor = this.listNeighbor(id);
    if (pinnedUrl) {
      this.host.openedPinned.delete(id);
      this.host.unloadPinned(this.host.tabs[index], pinnedUrl, partner ?? neighbor);
      return;
    }
    this.host.reanchorOpenedPinned(id);
    const [tab] = this.host.tabs.splice(index, 1);
    this.host.coUse.forget(tab.id);

    if (!tab.isPrivate) {
      this.remember(tab);
      this.options.onClosedChanged?.();
    }
    this.host.destroyView(tab);
    this.host.autoReloader.sync();
    this.host.endMode(modeOf(tab));

    const opener = tab.openerId ? this.host.find(tab.openerId) : undefined;
    if (this.manager.activeTabId === id) {
      this.host.clearActive();
      const next = partner ?? (opener && this.isOpen(opener) ? opener.id : neighbor);
      if (next) this.manager.activate(next);
      else this.leaveEmpty();
      return;
    }
    if (opener) this.host.freezer.maybeFreeze(opener);
    if (partner) this.host.showVisible();
    this.host.changed(true);
  }

  listNeighbor(id: TabId): TabId | null {
    const order = this.host.listOrder();
    const position = order.findIndex((tab) => tab.id === id);
    if (position < 0) return null;
    const after = order.slice(position + 1).find((tab) => this.isOpen(tab));
    return (after ?? order.slice(0, position).findLast((tab) => this.isOpen(tab)))?.id ?? null;
  }

  reopenClosed(id?: string): void {
    if (this.options.privateWindow || this.manager.activeIsPrivate) return;
    const { closed } = this.options;
    const index = id === undefined ? closed.length - 1 : closed.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const [saved] = closed.splice(index, 1);
    this.options.onClosedChanged?.();
    const tab = this.host.createRecord({ ...saved, id: undefined, space: this.manager.activeSpaceId });
    this.host.insertAfterActive(tab);
    this.manager.activate(tab.id);
  }

  // Removing a space or replacing its pins removes the records too, including pinned tabs.
  closeTabs(list: Tab[]): void {
    for (const tab of list) {
      this.host.leaveSplit(tab.id);
      this.host.openedPinned.delete(tab.id);
      this.host.selected().delete(tab.id);
      this.host.coUse.forget(tab.id);
      this.host.destroyView(tab);
      this.host.tabs.splice(this.host.tabs.indexOf(tab), 1);
      if (tab.isPrivate) continue;
      this.remember(tab);
    }
    if (!list.length) return;
    this.options.onClosedChanged?.();
    this.host.autoReloader.sync();
  }
}
