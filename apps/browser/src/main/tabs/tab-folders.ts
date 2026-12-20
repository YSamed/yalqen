import type { TabId } from '../../shared/types.js';
import { organizeTabs, type OrganizeGroup, type OrganizeMotion } from '../../shared/tab-organize.js';
import type { SavedGroups } from './persistence.js';
import type { Tab } from './tab.js';
import {
  canNestGroup,
  groupAncestors,
  groupOrder,
  MAX_TAB_GROUPS,
  parseGroupParents,
  pruneGroupParents,
  tabGroupName,
  type TabGroup,
} from '../../shared/tab-groups.js';

interface GroupState {
  collapsed: Set<string>;
  parents: Map<string, string>;
}

interface FolderHost {
  tabs: Tab[];
  space(): string;
  here(): Tab[];
  selected(): ReadonlySet<TabId>;
  favorites(): Iterable<TabId>;
  together(a: TabId, b: TabId): number;
  find(id: TabId): Tab | undefined;
  changed(): void;
}

export class TabFolders {
  private readonly groupStates = new Map<string, GroupState>();
  private organizeUndo: Map<TabId, string> | null = null;

  constructor(private readonly host: FolderHost) {}

  private get here(): Tab[] {
    return this.host.here();
  }

  private get tabs(): Tab[] {
    return this.host.tabs;
  }

  retainSpaces(ids: string[]): void {
    for (const id of this.groupStates.keys()) if (!ids.includes(id)) this.groupStates.delete(id);
  }

  private stateFor(space: string): GroupState {
    let state = this.groupStates.get(space);
    if (!state) this.groupStates.set(space, (state = { collapsed: new Set(), parents: new Map() }));
    return state;
  }

  private get groups(): GroupState {
    return this.stateFor(this.host.space());
  }

  get collapsedGroups(): Set<string> {
    return this.groups.collapsed;
  }

  private get groupParents(): Map<string, string> {
    return this.groups.parents;
  }

  private set groupParents(parents: Map<string, string>) {
    this.groups.parents = parents;
  }

  loadGroups(space: string, saved: SavedGroups): void {
    const collapsed = new Set<string>();
    if (Array.isArray(saved.collapsedGroups))
      for (const name of saved.collapsedGroups.slice(0, 50)) {
        const valid = tabGroupName(name);
        if (valid) collapsed.add(valid);
      }
    this.groupStates.set(space, { collapsed, parents: parseGroupParents(saved.groupParents) });
  }

  importGroups(saved: SavedGroups, space: string): void {
    const state = this.stateFor(space);
    const existing = new Set(
      groupOrder(this.usedGroups(this.tabs.filter((tab) => tab.space === space)), state.parents),
    );
    for (const [name, parent] of parseGroupParents(saved.groupParents))
      if (!state.parents.has(name) && canNestGroup(state.parents, name, parent)) state.parents.set(name, parent);
    for (const name of saved.collapsedGroups ?? []) if (!existing.has(name)) state.collapsed.add(name);
  }

  savedGroups(space: string, kept: readonly Tab[]): SavedGroups {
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
  }

  mirrorParents(): Record<string, Record<string, string>> {
    return Object.fromEntries(
      [...this.groupStates].map(([space, state]) => [space, Object.fromEntries(state.parents)]),
    );
  }

  groupParentsOf(space: string): Map<string, string> {
    return this.groupStates.get(space)?.parents ?? new Map();
  }

  setGroupParentsOf(space: string, parents: Map<string, string>): void {
    const state = this.groupStates.get(space);
    if (state) state.parents = parents;
    else this.groupStates.set(space, { collapsed: new Set(), parents });
  }

  liveParents(): Map<string, string> {
    this.groupParents = pruneGroupParents(this.groupParents, this.usedGroups());
    return this.groupParents;
  }

  private usedGroups(tabs: readonly Tab[] = this.here): string[] {
    return tabs.flatMap((tab) => (tab.group ? [tab.group] : []));
  }

  hasGroup(name: string): boolean {
    return groupOrder(this.usedGroups(), this.liveParents()).includes(name);
  }

  expandGroup(name: string): void {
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
    const selected = this.host.selected();
    const ids = selected.has(id) ? selected : new Set([id]);
    const name = value === null ? null : tabGroupName(value);
    if (value !== null && !name) return false;
    if (name && !this.hasGroup(name) && this.groupView().length >= MAX_TAB_GROUPS) return false;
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
    this.host.changed();
    return true;
  }

  newGroupName(base: string, taken = new Set(this.groupView().map((group) => group.name))): string {
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base} ${n}`;
      if (!taken.has(name)) return name;
    }
  }

  organizeCandidates(): Tab[] {
    const favorites = new Set(this.host.favorites());
    return this.here.filter(
      (tab) =>
        !tab.group &&
        !tab.pinnedUrl &&
        !tab.isPrivate &&
        !tab.developer &&
        !favorites.has(tab.id) &&
        /^https?:/i.test(tab.url),
    );
  }

  organizeSuggestions(fallbackName: string): (OrganizeGroup & { name: string })[] {
    const existing = this.groupView();
    const taken = new Set(existing.map((group) => group.name));
    const openers = new Map(this.tabs.map((tab) => [tab.id, { title: tab.title, url: tab.url }]));
    const tabs = this.organizeCandidates().map(({ id, title, url, openedBy }) => ({ id, title, url, openedBy }));
    return organizeTabs({ tabs, openers, together: (a, b) => this.host.together(a, b) })
      .slice(0, Math.max(0, MAX_TAB_GROUPS - existing.length))
      .map((group) => {
        const name = this.newGroupName(tabGroupName(group.name) ?? fallbackName, taken);
        taken.add(name);
        return { ...group, name };
      });
  }

  applyOrganize(
    groups: readonly Pick<OrganizeGroup, 'name' | 'tabIds' | 'reason'>[],
    announce?: (motion: OrganizeMotion) => void,
  ): number {
    const candidates = new Set(this.organizeCandidates().map((tab) => tab.id));
    const applied = new Map<TabId, string>();
    const motion: OrganizeMotion = { undo: false, groups: [] };
    for (const group of groups) {
      if (this.groupView().length >= MAX_TAB_GROUPS) break;
      const name = tabGroupName(group.name);
      if (!name || this.hasGroup(name)) continue;
      const tabIds = group.tabIds.filter((id) => candidates.has(id) && !applied.has(id) && this.host.find(id));
      for (const id of tabIds) {
        this.host.find(id)!.group = name;
        applied.set(id, name);
      }
      if (tabIds.length) motion.groups.push({ name, reason: group.reason, tabIds });
    }
    if (applied.size === 0) return 0;
    this.organizeUndo = applied;
    announce?.(motion);
    this.host.changed();
    return new Set(applied.values()).size;
  }

  get canUndoOrganize(): boolean {
    return [...(this.organizeUndo ?? [])].some(([id, name]) => this.host.find(id)?.group === name);
  }

  // Only tabs still in the folder they were filed into go back; later moves and renames by the user stay.
  undoOrganize(announce?: (motion: OrganizeMotion) => void): boolean {
    const applied = this.organizeUndo;
    this.organizeUndo = null;
    const returned: TabId[] = [];
    for (const [id, name] of applied ?? []) {
      const tab = this.host.find(id);
      if (tab?.group !== name) continue;
      tab.group = null;
      returned.push(id);
    }
    if (returned.length === 0) return false;
    announce?.({ undo: true, groups: [{ name: '', reason: null, tabIds: returned }] });
    this.host.changed();
    return true;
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
    this.host.changed();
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
    this.host.changed();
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
    this.host.changed();
    return true;
  }

  toggleGroup(value: unknown): void {
    const name = tabGroupName(value);
    if (!name || !this.hasGroup(name)) return;
    if (!this.collapsedGroups.delete(name)) this.collapsedGroups.add(name);
    this.host.changed();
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
    this.host.changed();
  }
}
