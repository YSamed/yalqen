import type { TabId } from '../../shared/types.js';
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
  sessions: Pick<TabSessions, 'spaceIds' | 'markSeeded' | 'seededSpaces'>;
  isVisible(tab: Tab): boolean;
  createRecord(saved: Partial<SavedTab> & { url: string }): Tab;
  leaveSplit(id: TabId): TabId | null;
  listNeighbor(id: TabId): TabId | null;
  dropMirrored(tab: Tab): void;
}

// Windows share only their pinned tabs, and each window browses its own copy of them.
export class TabMirroring {
  constructor(private readonly host: MirrorHost) {}

  mirrorState(): MirrorState {
    const favorites = new Set(this.host.favoriteTabs.values());
    const tabs = this.host.tabs.flatMap((tab): MirrorTab[] => {
      if (!tab.pinnedUrl || !this.mirrors(tab) || favorites.has(tab.id)) return [];
      return [
        {
          link: tab.link,
          url: tab.pinnedUrl,
          title: tab.title,
          faviconUrl: tab.faviconUrl,
          pinnedUrl: tab.pinnedUrl,
          group: tab.group,
          space: tab.space,
          inactiveSince: this.host.isVisible(tab) ? Date.now() : tab.inactiveSince,
        },
      ];
    });
    return {
      tabs,
      groupParents: this.host.folders.mirrorParents(),
      spaces: this.host.sessions.seededSpaces(),
    };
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
      if (!tab) continue;
      // A page open here outlives a pin removed elsewhere: it stays as an ordinary tab of this window.
      if (liveContents(tab)) {
        tab.pinnedUrl = null;
        this.host.openedPinned.delete(tab.id);
        changed = true;
        continue;
      }
      if (tab.id === activeId) next = this.host.leaveSplit(tab.id) ?? this.host.listNeighbor(tab.id);
      this.host.dropMirrored(tab);
      byLink.delete(link);
      changed = true;
    }
    for (const source of state.tabs) {
      if (!spaces.includes(source.space)) continue;
      const tab = byLink.get(source.link);
      if (tab) {
        // Unpinned here and not yet told to the others: only a new pin elsewhere may pin it again.
        if (tab.pinnedUrl || added.has(source.link)) changed = this.updateMirrored(tab, source) || changed;
        continue;
      }
      if (!added.has(source.link)) continue;
      const copy = this.host.createRecord({ ...source, id: undefined });
      this.host.tabs.push(copy);
      byLink.set(source.link, copy);
      this.host.sessions.markSeeded(source.space);
      changed = true;
    }
    for (const space of state.spaces) if (spaces.includes(space)) this.host.sessions.markSeeded(space);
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
      if (!tab.view) {
        tab.url = source.url;
        tab.title = source.title;
        tab.faviconUrl = source.faviconUrl;
        tab.history = null;
      }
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
    if (source.inactiveSince > tab.inactiveSince && !this.host.isVisible(tab)) tab.inactiveSince = source.inactiveSince;
    return changed;
  }
}
