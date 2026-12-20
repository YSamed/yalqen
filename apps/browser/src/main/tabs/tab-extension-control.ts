import type { WebContents } from 'electron';
import type { TabId } from '../../shared/types.js';
import type { PersistChange } from './persistence.js';
import { liveContents, type Tab } from './tab.js';
import { MAX_TAB_GROUPS, tabGroupName } from '../../shared/tab-groups.js';
import type { TabFolders } from './tab-folders.js';
import type { TabManager } from './tabs.js';

interface ExtensionTabHost {
  tabs: readonly Tab[];
  here(): Tab[];
  find(id: TabId): Tab | undefined;
  folders: Pick<TabFolders, 'hasGroup' | 'expandGroup' | 'collapsedGroups'>;
  changed(persist: PersistChange): void;
}

export class TabExtensionControl {
  constructor(
    private readonly manager: Pick<
      TabManager,
      | 'activeTabId'
      | 'open'
      | 'activate'
      | 'close'
      | 'activeContents'
      | 'move'
      | 'duplicate'
      | 'discard'
      | 'togglePin'
      | 'toggleMute'
      | 'groupView'
      | 'newGroupName'
      | 'renameGroup'
      | 'toggleGroup'
    >,
    private readonly host: ExtensionTabHost,
  ) {}

  hasContents(contents: WebContents): boolean {
    return this.host.tabs.some((tab) => tab.view?.webContents === contents);
  }

  openContents(url: string | null, activate: boolean): WebContents | null {
    const previous = this.manager.activeTabId;
    const id = this.manager.open(url ?? undefined, { activate, isPrivate: false });
    if (id === previous) return null;
    const tab = this.host.find(id);
    if (tab && activate && previous) tab.openerId = previous;
    if (tab && previous) tab.openedBy = { id: previous, kind: 'active' };
    return liveContents(tab) ?? null;
  }

  closeContents(contents: WebContents): boolean {
    const tab = this.host.tabs.find((candidate) => candidate.view?.webContents === contents);
    if (tab) this.manager.close(tab.id);
    return tab !== undefined;
  }

  isActiveContents(contents: WebContents): boolean {
    return this.manager.activeContents() === contents;
  }

  extensionControl(contents: WebContents) {
    const tab = this.host.tabs.find((candidate) => candidate.view?.webContents === contents);
    if (!tab) return null;
    const { id } = tab;
    return {
      index: this.host.here().findIndex((candidate) => candidate.id === id),
      pinned: tab.pinnedUrl !== null,
      muted: tab.muted,
      activate: () => this.manager.activate(id),
      move: (index: number) => this.manager.move(id, index),
      duplicate: () => {
        const copy = this.manager.duplicate(id);
        return copy ? liveContents(this.host.find(copy)) : null;
      },
      discard: () => this.manager.discard(id),
      setPinned: (pinned: boolean) => {
        if ((tab.pinnedUrl !== null) !== pinned) this.manager.togglePin(id);
      },
      setMuted: (muted: boolean) => {
        if (tab.muted !== muted) this.manager.toggleMute(id);
      },
      group: tab.group,
      setGroup: (value: string | null) => {
        const name = value === null ? null : tabGroupName(value);
        if (value !== null && !name) return false;
        if (name && !this.host.folders.hasGroup(name) && this.manager.groupView().length >= MAX_TAB_GROUPS)
          return false;
        if (tab.group === name) return true;
        tab.group = name;
        if (name) this.host.folders.expandGroup(name);
        this.host.changed(true);
        return true;
      },
    };
  }

  extensionGroups() {
    return {
      list: () => this.manager.groupView(),
      newName: (base: string) => this.manager.newGroupName(base),
      rename: (name: string, next: string) => name === next || this.manager.renameGroup(name, next),
      setCollapsed: (name: string, collapsed: boolean) => {
        if (this.host.folders.collapsedGroups.has(name) !== collapsed) this.manager.toggleGroup(name);
      },
    };
  }
}
