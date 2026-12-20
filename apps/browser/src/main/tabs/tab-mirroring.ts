import { NEW_TAB_URL, type TabId } from '../../shared/types.js';
import type { SavedTab } from './persistence.js';
import { liveContents, type Tab } from './tab.js';
import { mirrorOrder, type MirrorChange, type MirrorState, type MirrorTab } from './shared-tabs.js';
import { parseGroupParents } from '../../shared/tab-groups.js';
import type { TabFolders } from './tab-folders.js';
import type { TabSessions } from './tab-sessions.js';

interface MirrorHost {
  tabs: Tab[];
  favoriteTabs: ReadonlyMap<string, TabId>;
  openedPinned: Map<TabId, TabId | null>;
  folders: Pick<TabFolders, 'mirrorParents' | 'groupParentsOf' | 'setGroupParentsOf'>;
  sessions: Pick<TabSessions, 'spaceIds' | 'markSeeded'>;
  isVisible(tab: Tab): boolean;
  createRecord(saved: Partial<SavedTab> & { url: string }): Tab;
  leaveSplit(id: TabId): TabId | null;
  listNeighbor(id: TabId): TabId | null;
  dropMirrored(tab: Tab): void;
}

export class TabMirroring {
  constructor(private readonly host: MirrorHost) {}

  mirrorState(): MirrorState {
    const favorites = new Set(this.host.favoriteTabs.values());
    const tabs: MirrorTab[] = this.host.tabs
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
        inactiveSince: this.host.isVisible(tab) ? Date.now() : tab.inactiveSince,
      }));
    const groupParents = this.host.folders.mirrorParents();
    return { tabs, groupParents };
  }

  activityOf(link: string): number | null {
    const tab = this.host.tabs.find((item) => item.link === link && this.mirrors(item));
    if (!tab) return null;
    return this.host.isVisible(tab) ? Date.now() : tab.inactiveSince;
  }

  // No result means nothing changed. An undefined next tab keeps the current selection,
  // while null means the active tab was removed without a known replacement.
  applyMirror(
    { state, added, removed }: MirrorChange,
    activeId: TabId | null,
  ): { next: TabId | null | undefined } | null {
    const spaces = this.host.sessions.spaceIds();
    const byLink = new Map(this.host.tabs.filter((tab) => this.mirrors(tab)).map((tab) => [tab.link, tab]));
    let next: TabId | null | undefined;
    let changed = false;
    for (const link of removed) {
      const tab = byLink.get(link);
      // A copy with unsaved input stays here; closing it elsewhere must not lose what was typed.
      if (!tab || (tab.edited && liveContents(tab))) continue;
      if (tab.id === activeId) next = this.host.leaveSplit(tab.id) ?? this.host.listNeighbor(tab.id);
      this.host.dropMirrored(tab);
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
      const copy = this.host.createRecord({ ...source, id: undefined });
      this.host.tabs.push(copy);
      byLink.set(source.link, copy);
      this.host.sessions.markSeeded(source.space);
      changed = true;
    }
    const slots = this.host.tabs.flatMap((tab, index) => (this.mirrors(tab) ? [index] : []));
    const ordered = mirrorOrder(
      slots.map((slot) => this.host.tabs[slot]),
      (tab) => tab.link,
      state.tabs.map((tab) => tab.link),
    );
    slots.forEach((slot, index) => {
      if (this.host.tabs[slot] === ordered[index]) return;
      this.host.tabs[slot] = ordered[index];
      changed = true;
    });
    for (const [space, parents] of Object.entries(state.groupParents)) {
      if (
        !spaces.includes(space) ||
        JSON.stringify(Object.fromEntries(this.host.folders.groupParentsOf(space))) === JSON.stringify(parents)
      )
        continue;
      this.host.folders.setGroupParentsOf(space, parseGroupParents(parents));
      changed = true;
    }
    return changed ? { next } : null;
  }

  private mirrors(tab: Tab): boolean {
    return !tab.isPrivate && !tab.developer;
  }

  private updateMirrored(tab: Tab, source: MirrorTab): boolean {
    let changed = false;
    if (tab.pinnedUrl !== source.pinnedUrl) {
      tab.pinnedUrl = source.pinnedUrl;
      if (!tab.pinnedUrl) this.host.openedPinned.delete(tab.id);
      changed = true;
    }
    if (tab.group !== source.group) {
      tab.group = source.group;
      changed = true;
    }
    if (tab.space !== source.space) {
      this.host.leaveSplit(tab.id);
      tab.space = source.space;
      this.host.sessions.markSeeded(source.space);
      changed = true;
    }
    if (!tab.view && tab.url !== source.url) {
      tab.url = source.url;
      tab.title = source.title;
      tab.faviconUrl = source.faviconUrl;
      tab.history = null;
      changed = true;
    }
    if (source.inactiveSince > tab.inactiveSince && !this.host.isVisible(tab)) tab.inactiveSince = source.inactiveSince;
    return changed;
  }
}
