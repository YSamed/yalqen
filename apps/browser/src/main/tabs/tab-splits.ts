import type { Rectangle } from 'electron';
import { NEW_TAB_URL, type TabId } from '../../shared/types.js';
import type { PaneSlot } from './page-placement.js';
import { resizeWeights, validWeights } from '../../shared/split-layout.js';
import type { PersistChange, SavedSplit } from './persistence.js';
import type { Tab } from './tab.js';
import type { TabManager } from './tabs.js';

export const MAX_SPLIT_PANES = 4;
export type SplitSide = 'left' | 'right';

interface SplitHost {
  find(id: TabId): Tab | undefined;
  listOrder(): Tab[];
  focusSearch(id: TabId): void;
  clearSelection(): void;
  showVisible(): void;
  bounds(): Rectangle;
  relayout(): void;
  changed(persist: PersistChange): void;
}

export class TabSplits {
  readonly splits: TabId[][] = [];
  // A pane group's identity ties its widths to its current members.
  readonly splitWeights = new WeakMap<TabId[], number[]>();
  private splitPreview: SplitSide | null = null;

  constructor(
    private readonly manager: Pick<TabManager, 'activeTabId' | 'activePageFullScreen' | 'activate' | 'open'>,
    private readonly host: SplitHost,
  ) {}

  get canSplitActive(): boolean {
    return this.manager.activeTabId !== null && (this.splitOf(this.manager.activeTabId)?.length ?? 1) < MAX_SPLIT_PANES;
  }

  canSplitWithActive(id: TabId): boolean {
    const active = this.manager.activeTabId;
    if (!active || active === id || !this.host.find(id)) return false;
    const split = this.splitOf(active) ?? [active];
    return !split.includes(id) && split.length < MAX_SPLIT_PANES;
  }

  splitWithActive(id: TabId, side: unknown = 'right'): void {
    if (!this.manager.activeTabId || !this.canSplitWithActive(id)) return;
    const current = this.splitOf(this.manager.activeTabId) ?? [this.manager.activeTabId];
    this.splitPreview = null;
    this.split(side === 'left' ? [id, ...current] : [...current, id], true);
  }

  splitInto(id: TabId, target: TabId): void {
    if (id === target || !this.host.find(id) || !this.host.find(target)) return;
    const current = this.splitOf(target) ?? [target];
    if (current.includes(id) || current.length >= MAX_SPLIT_PANES) return;
    this.splitPreview = null;
    this.split([...current, id], true);
  }

  splitWithNewTab(): void {
    const active = this.manager.activeTabId;
    if (!active) return;
    if (this.splitOf(active)) {
      this.unsplit(active);
      return;
    }
    const id = this.manager.open(NEW_TAB_URL, { activate: false });
    this.splitWithActive(id);
    this.host.focusSearch(id);
    this.manager.activate(id);
  }

  previewSplit(id: TabId | null, side: unknown): void {
    const next = id && this.canSplitWithActive(id) ? (side === 'left' ? 'left' : 'right') : null;
    if (next === this.splitPreview) return;
    this.splitPreview = next;
    this.host.relayout();
  }

  split(ids: readonly TabId[], keepOrder = false): void {
    const members = new Set(ids.filter((id) => this.host.find(id)));
    if (members.size < 2 || members.size > MAX_SPLIT_PANES) return;
    for (const id of members) {
      this.leaveSplit(id);
      const tab = this.host.find(id);
      if (tab) tab.unlisted = false;
    }
    const ordered = keepOrder
      ? [...members]
      : this.host
          .listOrder()
          .map((tab) => tab.id)
          .filter((id) => members.has(id));
    this.splits.push(ordered);
    if (this.manager.activeTabId && members.has(this.manager.activeTabId)) {
      this.host.clearSelection();
      this.host.showVisible();
      this.host.changed(true);
    } else {
      this.manager.activate(ordered[0]);
    }
  }

  unsplit(id: TabId): void {
    const split = this.splitOf(id);
    if (!split) return;
    this.splits.splice(this.splits.indexOf(split), 1);
    this.host.showVisible();
    this.host.changed(true);
  }

  splitOf(id: TabId | null): TabId[] | undefined {
    return id ? this.splits.find((split) => split.includes(id)) : undefined;
  }

  leaveSplit(id: TabId): TabId | null {
    const split = this.splitOf(id);
    if (!split) return null;
    split.splice(split.indexOf(id), 1);
    if (split.length < 2) this.splits.splice(this.splits.indexOf(split), 1);
    return split[0] ?? null;
  }

  visibleIds(): TabId[] {
    const active = this.manager.activeTabId;
    if (!active) return [];
    const split = this.splitOf(active);
    return split && !this.manager.activePageFullScreen ? split : [active];
  }

  slotOf(tab: Tab): PaneSlot | null {
    const visible = this.visibleIds();
    const index = visible.indexOf(tab.id);
    const preview = this.splitPreview;
    const count = visible.length + (preview ? 1 : 0);
    const weights = preview ? undefined : this.splitWeights.get(visible);
    if (count < 2 || index < 0) return null;
    const slot = { index: index + (preview === 'left' ? 1 : 0), count };
    return weights ? { ...slot, weights } : slot;
  }

  resizeSplit(index: number, x: number): void {
    const split = this.splitOf(this.manager.activeTabId);
    if (!split || !Number.isInteger(index) || index < 0 || index >= split.length - 1 || !Number.isFinite(x)) return;
    this.splitWeights.set(
      split,
      resizeWeights(this.host.bounds(), this.splitWeights.get(split), split.length, index, x),
    );
    this.host.relayout();
    this.host.changed('lazy');
  }

  restoreSplits(saved: unknown): void {
    if (!Array.isArray(saved)) return;
    for (const entry of saved as (Partial<SavedSplit> | null)[]) {
      if (!Array.isArray(entry?.tabs)) continue;
      const tabs = [...new Set(entry.tabs)].flatMap((id) => this.host.find(id) ?? []);
      if (tabs.length < 2 || tabs.length > MAX_SPLIT_PANES) continue;
      if (tabs.some((tab) => tab.space !== tabs[0].space || this.splitOf(tab.id))) continue;
      const split = tabs.map((tab) => tab.id);
      this.splits.push(split);
      if (validWeights(entry.weights, split.length)) this.splitWeights.set(split, entry.weights);
    }
  }

  savedSplits(kept: readonly Tab[]): SavedSplit[] {
    const ids = new Set(kept.map((tab) => tab.id));
    return this.splits.flatMap((split) => {
      const tabs = split.filter((id) => ids.has(id));
      if (tabs.length < 2) return [];
      const weights = this.splitWeights.get(split);
      return [{ tabs, ...(weights?.length === tabs.length && { weights }) }];
    });
  }
}
