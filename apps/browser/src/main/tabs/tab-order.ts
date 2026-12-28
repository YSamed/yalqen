import { groupAncestors } from '../../shared/tab-groups.js';
import { moveTabSelection } from '../../shared/tab-selection.js';
import type { TabId } from '../../shared/types.js';
import { cycleRecentTabs, tabForShortcut, tabListOrder, type TabCycle } from './tab-shortcuts.js';
import type { Tab } from './tab.js';
import type { TabManager } from './tabs.js';

interface OrderHost {
  tabs: Tab[];
  openedPinned: Map<TabId, TabId | null>;
  here(): Tab[];
  visibleIds(): TabId[];
  groupParents(): Map<string, string>;
  collapsedGroups(): ReadonlySet<string>;
  selected(): ReadonlySet<TabId>;
  pinnedTilesOnly(): boolean;
  find(id: TabId): Tab | undefined;
  changed(persist: boolean): void;
}

export class TabOrder {
  private recentCycle: TabCycle | null = null;
  private readonly lastShown = new WeakMap<Tab, number>();

  constructor(
    private readonly manager: Pick<TabManager, 'activeTabId' | 'activeSpaceId' | 'activate'>,
    private readonly host: OrderHost,
  ) {}

  remember(tab: Tab): void {
    this.lastShown.set(tab, tab.inactiveSince);
  }

  listOrder(): Tab[] {
    return tabListOrder(this.host.here(), this.host.openedPinned, this.host.groupParents());
  }

  /** The rows of the sidebar, where an open pinned tab outside a folder may have only its tile. */
  rows(): Tab[] {
    const ordered = this.listOrder();
    return this.host.pinnedTilesOnly() ? ordered.filter((tab) => !tab.pinnedUrl || tab.group) : ordered;
  }

  selectionOrder(): Tab[] {
    const ordered = this.rows();
    const seen = new Set(ordered.map((tab) => tab.id));
    return [...this.host.here().filter((tab) => tab.pinnedUrl && !seen.has(tab.id)), ...ordered];
  }

  get selectedTabIds(): TabId[] {
    const selected = this.host.selected();
    return this.selectionOrder()
      .filter((tab) => selected.has(tab.id))
      .map((tab) => tab.id);
  }

  move(id: TabId, toIndex: number): void {
    const here = this.host.here();
    const from = here.findIndex((tab) => tab.id === id);
    if (from < 0) return;
    const selected = this.selectedTabIds;
    if (
      selected.includes(id) &&
      here.some((tab) => this.host.selected().has(tab.id) && !!tab.pinnedUrl !== !!here[from].pinnedUrl)
    )
      return;
    const ordered = moveTabSelection(here, selected, id, toIndex);
    const slots = this.host.tabs.flatMap((tab, index) => (tab.space === this.manager.activeSpaceId ? [index] : []));
    slots.forEach((slot, index) => (this.host.tabs[slot] = ordered[index]));
    this.host.changed(true);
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
    const slots = this.host.tabs.flatMap((tab, index) =>
      (!tab.pinnedUrl || tab.group) && rank.has(tab.id) ? [index] : [],
    );
    const sorted = slots.map((slot) => this.host.tabs[slot]).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    slots.forEach((slot, index) => (this.host.tabs[slot] = sorted[index]));
    const anchors: [TabId, TabId | null][] = [];
    let anchor: TabId | null = null;
    for (const item of rest) {
      const tab = this.host.find(item);
      if (!tab?.pinnedUrl) anchor = item;
      else if (!tab.group && this.host.openedPinned.has(item)) anchors.push([item, anchor]);
    }
    for (const [item] of anchors) this.host.openedPinned.delete(item);
    for (const [item, value] of anchors) this.host.openedPinned.set(item, value);
    this.host.changed(true);
  }

  selectByIndex(index: number): void {
    const parents = this.host.groupParents();
    const shown = (tab: Tab) =>
      !tab.group ||
      ![tab.group, ...groupAncestors(parents, tab.group)].some((name) => this.host.collapsedGroups().has(name));
    const tab = tabForShortcut(this.rows().filter(shown), index);
    if (tab) this.manager.activate(tab.id);
  }

  selectRelative(offset: number): void {
    const here = this.host.here();
    if (here.length < 2 || !this.manager.activeTabId) return;
    const count = here.length;
    const index = (((here.findIndex((tab) => tab.id === this.manager.activeTabId) + offset) % count) + count) % count;
    this.manager.activate(here[index].id);
  }

  selectRecent(offset: number): void {
    if (!this.manager.activeTabId) return;
    const visible = this.host.visibleIds();
    const tabs = this.listOrder().map((tab) => ({
      id: tab.id,
      usedAt: visible.includes(tab.id) ? Infinity : (this.lastShown.get(tab) ?? 0),
    }));
    this.recentCycle = cycleRecentTabs(tabs, this.manager.activeTabId, offset, Date.now(), this.recentCycle);
    if (this.recentCycle) this.manager.activate(this.recentCycle.ids[this.recentCycle.index]);
  }
}
