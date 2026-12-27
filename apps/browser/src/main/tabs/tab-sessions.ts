import { randomUUID } from 'node:crypto';
import type { Session } from 'electron';
import type { TabId } from '../../shared/types.js';
import type { PersistChange, SavedTab, SavedWindow } from './persistence.js';
import { captureHistory, liveContents, savedTab, type Tab } from './tab.js';
import { DEFAULT_SPACE_ID } from '../../shared/workspaces.js';
import type { TabManagerOptions } from './tab-manager-options.js';
import type { TabFolders } from './tab-folders.js';
import type { TabManager } from './tabs.js';
import type { TabSplits } from './tab-splits.js';

interface SessionHost {
  tabs: Tab[];
  folders: TabFolders;
  openedPinned: Map<TabId, TabId | null>;
  find(id: TabId): Tab | undefined;
  listOrder(): Tab[];
  clearActive(): void;
  resetSelection(): void;
  createRecord(saved: Partial<SavedTab> & { url: string }): Tab;
  closeTabs(tabs: Tab[]): void;
  destroyView(tab: Tab): void;
  showVisible(): void;
  isVisible(tab: Tab): boolean;
  changed(persist: PersistChange): void;
}

export class TabSessions {
  private space = DEFAULT_SPACE_ID;
  private readonly seeded = new Set([DEFAULT_SPACE_ID]);
  private readonly spaceActive = new Map<string, TabId>();

  constructor(
    private readonly manager: Pick<TabManager, 'activeTabId' | 'activate' | 'open'>,
    private readonly options: Pick<
      TabManagerOptions,
      | 'spaceIds'
      | 'spaceSeed'
      | 'spaceSession'
      | 'session'
      | 'privateSession'
      | 'developerSession'
      | 'privateWindow'
      | 'developerWindow'
    >,
    private readonly panes: Pick<TabSplits, 'restoreSplits' | 'savedSplits'>,
    private readonly host: SessionHost,
  ) {}

  get activeSpaceId(): string {
    return this.space;
  }

  markSeeded(space: string): void {
    this.seeded.add(space);
  }

  seededSpaces(): string[] {
    return [...this.seeded];
  }

  forgetActive(tab: Tab): void {
    if (this.spaceActive.get(tab.space) === tab.id) this.spaceActive.delete(tab.space);
  }

  spaceIds(): string[] {
    return [DEFAULT_SPACE_ID, ...(this.options.spaceIds?.() ?? [])];
  }

  switchSpace(id: string): void {
    if (id === this.space || !this.spaceIds().includes(id)) return;
    this.enterSpace(id);
    const remembered = this.spaceActive.get(id);
    const target = this.host.tabs.find((tab) => tab.space === id && tab.id === remembered) ?? this.host.listOrder()[0];
    if (target) {
      this.manager.activate(target.id);
    } else {
      this.host.clearActive();
      this.manager.open();
    }
  }

  switchSpaceByIndex(index: number): void {
    const id = this.spaceIds()[index];
    if (id !== undefined) this.switchSpace(id);
  }

  // A deleted space takes all its tabs, pinned ones too; they stay in recently closed.
  syncSpaces(): void {
    const ids = this.spaceIds();
    const gone = this.host.tabs.filter((tab) => !ids.includes(tab.space));
    const lostActive = gone.some((tab) => tab.id === this.manager.activeTabId);
    this.host.closeTabs(gone);
    if (!ids.includes(this.space)) this.space = DEFAULT_SPACE_ID;
    this.host.folders.retainSpaces(ids);
    for (const id of this.spaceActive.keys()) if (!ids.includes(id)) this.spaceActive.delete(id);
    for (const id of this.seeded) if (!ids.includes(id)) this.seeded.delete(id);
    this.realignSessions();
    if (lostActive) this.activateFirstOrOpen();
    this.host.changed(true);
  }

  private activateFirstOrOpen(): void {
    this.host.clearActive();
    const target = this.host.listOrder()[0];
    if (target) this.manager.activate(target.id);
    else this.manager.open();
  }

  // A restored tab whose space is missing may only mean the spaces did not load, so it is kept, but its pin
  // belonged to that space and must not join the main space's pins.
  moveToMainSpace(tab: Tab): void {
    tab.space = DEFAULT_SPACE_ID;
    if (!tab.pinnedUrl) return;
    tab.pinnedUrl = null;
    this.host.openedPinned.delete(tab.id);
  }

  private realignSessions(): void {
    let visible = false;
    for (const tab of this.host.tabs) if (this.dropForeignView(tab)) visible ||= this.host.isVisible(tab);
    if (visible) this.host.showVisible();
  }

  dropForeignView(tab: Tab): boolean {
    const contents = liveContents(tab);
    if (!contents || contents.session === this.sessionFor(tab)) return false;
    tab.history = captureHistory(tab);
    this.host.destroyView(tab);
    return true;
  }

  enterSpace(id: string): void {
    if (id === this.space) return;
    if (this.manager.activeTabId) this.spaceActive.set(this.space, this.manager.activeTabId);
    this.space = id;
    this.host.resetSelection();
    if (this.seeded.has(id)) return;
    this.seeded.add(id);
    const seed = this.options.spaceSeed?.(id);
    if (!seed?.tabs.length) return;
    this.host.folders.loadGroups(id, seed);
    const added = seed.tabs.map((saved) => this.host.createRecord({ ...saved, space: id }));
    this.host.tabs.push(...added);
    const first = added.find((tab) => tab.id === seed.activeTabId) ?? added[0];
    this.spaceActive.set(id, first.id);
  }

  restore(session: SavedWindow, url?: string, space?: string): void {
    const ids = this.spaceIds();
    this.host.folders.loadGroups(DEFAULT_SPACE_ID, session);
    for (const [id, saved] of Object.entries(session.spaceGroups ?? {}).slice(0, 50))
      if (ids.includes(id)) this.host.folders.loadGroups(id, saved);
    for (const id of session.seededSpaces ?? []) if (ids.includes(id)) this.seeded.add(id);
    for (const saved of session.tabs) {
      const tab = this.host.createRecord(saved);
      if (!ids.includes(tab.space)) this.moveToMainSpace(tab);
      this.host.tabs.push(tab);
    }
    for (const tab of this.host.tabs) if (tab.openedBy && !this.host.find(tab.openedBy.id)) tab.openedBy = null;
    this.panes.restoreSplits(session.splits);
    const active = session.activeTabId ? this.host.find(session.activeTabId) : undefined;
    if (active) {
      this.manager.activate(active.id);
    } else {
      this.manager.open(url, { space });
    }
  }

  importIntoSpace(saved: SavedWindow, space: string, keepLinks = false): void {
    this.host.folders.importGroups(saved, space);
    this.host.tabs.push(
      ...saved.tabs.map((tab) => this.host.createRecord({ ...tab, link: keepLinks ? tab.link : randomUUID(), space })),
    );
    this.host.changed(true);
  }

  replacePins(saved: SavedWindow, space: string): void {
    const pinned = this.host.tabs.filter((tab) => tab.space === space && tab.pinnedUrl);
    const lostActive = pinned.some((tab) => tab.id === this.manager.activeTabId);
    this.host.closeTabs(pinned);
    if (pinned.some((tab) => tab.id === this.spaceActive.get(space))) this.spaceActive.delete(space);
    this.importIntoSpace({ ...saved, tabs: saved.tabs.filter((tab) => tab.pinnedUrl) }, space, true);
    if (lostActive) this.activateFirstOrOpen();
  }

  toSavedWindow(only?: string): SavedWindow {
    const kept = this.host.tabs.filter((tab) => !tab.isPrivate && (only === undefined || tab.space === only));
    const groupsOf = (space: string) => this.host.folders.savedGroups(space, kept);
    const active = only === undefined || only === this.space ? this.manager.activeTabId : this.spaceActive.get(only);
    const spaceGroups = Object.fromEntries(
      [...new Set(kept.map((tab) => tab.space))]
        .filter((space) => space !== DEFAULT_SPACE_ID)
        .map((space) => [space, groupsOf(space)]),
    );
    const seeded = [...this.seeded].filter((id) => id !== DEFAULT_SPACE_ID);
    const splits = only === undefined ? this.panes.savedSplits(kept) : [];
    return {
      activeTabId: kept.some((tab) => tab.id === active) ? active! : (kept[0]?.id ?? null),
      tabs: kept.map((tab) => ({
        ...savedTab(tab),
        link: tab.link,
        inactiveSince: this.host.isVisible(tab) ? Date.now() : tab.inactiveSince,
      })),
      ...groupsOf(only ?? DEFAULT_SPACE_ID),
      ...(only === undefined && Object.keys(spaceGroups).length && { spaceGroups }),
      ...(only === undefined && seeded.length && { seededSpaces: seeded }),
      ...(splits.length && { splits }),
    };
  }

  activeSession(): Session {
    const id = this.manager.activeTabId;
    const tab = id ? this.host.find(id) : undefined;
    return this.sessionFor({
      isPrivate: tab?.isPrivate ?? this.options.privateWindow,
      developer: tab?.developer ?? this.options.developerWindow ?? false,
      space: tab?.space ?? this.space,
    });
  }

  tabSession(id: TabId): Session | null {
    const tab = this.host.find(id);
    return tab ? this.sessionFor(tab) : null;
  }

  sessionFor({ isPrivate, developer, space }: Pick<Tab, 'isPrivate' | 'developer' | 'space'>): Session {
    if (developer) return this.options.developerSession ?? this.options.privateSession;
    if (isPrivate) return this.options.privateSession;
    return this.options.spaceSession?.(space) ?? this.options.session;
  }
}
