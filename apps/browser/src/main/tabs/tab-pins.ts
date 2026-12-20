import type { TabId } from '../../shared/types.js';
import { leavesFavoriteSite, leavesPinnedSite } from './pinned-home.js';
import type { PersistChange } from './persistence.js';
import type { Tab } from './tab.js';
import type { TabFreezer } from './tab-freezer.js';
import type { TabManagerOptions } from './tab-manager-options.js';
import type { TabManager } from './tabs.js';

interface PinHost {
  tabs: readonly Tab[];
  openedPinned: Map<TabId, TabId | null>;
  favoriteTabs: Map<string, TabId>;
  here(): Tab[];
  find(id: TabId): Tab | undefined;
  freezer: Pick<TabFreezer, 'unfreeze' | 'maybeFreeze'>;
  dropForeignView(tab: Tab): void;
  destroyView(tab: Tab): void;
  showVisible(): void;
  changed(persist: PersistChange): void;
}

export class TabPins {
  constructor(
    private readonly manager: Pick<TabManager, 'activeTabId' | 'activeSpaceId' | 'open' | 'activate'>,
    private readonly options: Pick<TabManagerOptions, 'pinnedTabsStayHome' | 'linkPeek' | 'isFavorite' | 'onPeek'>,
    private readonly host: PinHost,
  ) {}

  togglePin(id: TabId): void {
    const tab = this.host.find(id);
    if (!tab) return;
    if (tab.pinnedUrl) {
      tab.pinnedUrl = null;
      this.host.openedPinned.delete(id);
      this.host.freezer.maybeFreeze(tab);
    } else {
      if (tab.isPrivate || !/^https?:/.test(tab.url)) return;
      this.reanchorOpenedPinned(id);
      this.host.openedPinned.set(id, this.previousUnpinnedId(id));
      tab.pinnedUrl = tab.url;
      this.host.freezer.unfreeze(tab);
    }
    this.host.changed(true);
  }

  private previousUnpinnedId(id: TabId): TabId | null {
    const space = this.host.find(id)?.space;
    const mates = this.host.tabs.filter((tab) => tab.space === space);
    return (
      mates
        .slice(
          0,
          mates.findIndex((tab) => tab.id === id),
        )
        .findLast((tab) => !tab.pinnedUrl)?.id ?? null
    );
  }

  reanchorOpenedPinned(id: TabId): void {
    const anchor = this.previousUnpinnedId(id);
    for (const [pinnedId, current] of this.host.openedPinned) {
      if (current === id) this.host.openedPinned.set(pinnedId, anchor);
    }
  }

  keepsPinnedHome(tab: Tab, url: string): boolean {
    return (
      tab.pinnedUrl !== null && this.options.pinnedTabsStayHome?.() === true && leavesPinnedSite(tab.pinnedUrl, url)
    );
  }

  openFromPinned(pinned: Tab, url: string): void {
    const opened = this.host.find(
      this.manager.open(url, { activate: true, isPrivate: false, openedBy: { id: pinned.id, kind: 'pinned' } }),
    );
    if (opened && opened !== pinned) opened.openerId = pinned.id;
  }

  peeksLinks(tab: Tab): boolean {
    return tab.id === this.manager.activeTabId && this.options.linkPeek?.() !== false;
  }

  peeksFromFavorite(tab: Tab, url: string): boolean {
    if (tab.pinnedUrl !== null || !this.peeksLinks(tab)) return false;
    for (const [favorite, id] of this.host.favoriteTabs) {
      if (id === tab.id && this.options.isFavorite?.(favorite)) return leavesFavoriteSite(favorite, tab.url, url);
    }
    return false;
  }

  leavePinned(pinned: Tab, url: string): void {
    if (this.peeksLinks(pinned)) this.options.onPeek(url, pinned.isPrivate, pinned.developer);
    else this.openFromPinned(pinned, url);
  }

  unloadPinned(tab: Tab, pinnedUrl: string, neighbor: TabId | null): void {
    this.host.destroyView(tab);
    tab.url = pinnedUrl;
    tab.history = null;
    tab.failed = false;
    tab.upgrade = null;
    tab.blockedPopups = [];
    if (this.manager.activeTabId !== tab.id) {
      this.host.showVisible();
      this.host.changed(true);
      return;
    }
    if (neighbor) this.manager.activate(neighbor);
    else this.manager.open();
  }

  openOrActivate(url: string): void {
    const remembered = this.host.favoriteTabs.get(url);
    const existing =
      (remembered && this.host.find(remembered)) || this.host.here().find((tab) => tab.url === url && !tab.isPrivate);
    if (existing) {
      existing.space = this.manager.activeSpaceId;
      this.host.dropForeignView(existing);
      this.host.favoriteTabs.set(url, existing.id);
      this.manager.activate(existing.id);
    } else this.host.favoriteTabs.set(url, this.manager.open(url));
  }
}
