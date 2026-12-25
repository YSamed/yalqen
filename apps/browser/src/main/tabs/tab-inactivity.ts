import type { TabId } from '../../shared/types.js';
import { shouldArchive } from './auto-archive.js';
import { shouldDiscard, type DiscardCandidate } from './memory-saver.js';
import type { PersistChange } from './persistence.js';
import { captureHistory, liveContents, type Tab } from './tab.js';
import { keepsPlaying, type TabFreezer } from './tab-freezer.js';
import type { TabManagerOptions } from './tab-manager-options.js';

interface InactivityHost {
  tabs: readonly Tab[];
  find(id: TabId): Tab | undefined;
  isVisible(tab: Tab): boolean;
  destroyView(tab: Tab): void;
  changed(persist?: PersistChange): void;
  closeApproved(id: TabId): void;
  freezer: Pick<TabFreezer, 'maybeFreeze' | 'unfreeze'>;
}

export class TabInactivity {
  constructor(
    private readonly options: Pick<TabManagerOptions, 'keepAwake' | 'sharedActivity' | 'freezeBackground'>,
    private readonly host: InactivityHost,
  ) {}

  discard(id: TabId): boolean {
    const tab = this.host.find(id);
    if (!tab?.view || this.host.isVisible(tab)) return false;
    tab.history = captureHistory(tab);
    this.host.destroyView(tab);
    this.host.changed(true);
    return true;
  }

  discardCandidates(): (DiscardCandidate & { id: TabId })[] {
    const candidates: (DiscardCandidate & { id: TabId })[] = [];
    for (const tab of this.host.tabs) {
      const contents = liveContents(tab);
      if (!contents) continue;
      candidates.push({
        id: tab.id,
        live: true,
        active: this.host.isVisible(tab),
        pinned: tab.pinnedUrl !== null,
        loading: tab.loading,
        audible: contents.isCurrentlyAudible() || keepsPlaying(tab),
        devToolsOpen: tab.devToolsShown,
        edited: tab.edited,
        keepAwake: this.keepsAwake(tab),
        inactiveSince: tab.inactiveSince,
      });
    }
    return candidates;
  }

  discardInactive(now: number, afterMinutes: number): number {
    let count = 0;
    for (const candidate of this.discardCandidates()) {
      if (shouldDiscard(candidate, now, afterMinutes) && this.discard(candidate.id)) count++;
    }
    return count;
  }

  private archivable(now: number, hours: number): Tab[] {
    return this.host.tabs.filter((tab) => {
      const contents = liveContents(tab);
      const candidate = {
        active: this.host.isVisible(tab),
        pinned: tab.pinnedUrl !== null,
        private: tab.isPrivate,
        loading: tab.loading,
        playing: !!contents?.isCurrentlyAudible() || keepsPlaying(tab) || tab.playingMedia > 0,
        devToolsOpen: tab.devToolsShown,
        edited: tab.edited,
        autoReload: tab.autoReload !== null,
        hasLiveChild: this.host.tabs.some((item) => item.openerId === tab.id && !!item.view),
        inactiveSince: Math.max(tab.inactiveSince, this.options.sharedActivity?.(tab.link) ?? 0),
      };
      return shouldArchive(candidate, now, hours);
    });
  }

  archivableLinks(now: number, hours: number): string[] {
    return this.archivable(now, hours).map((tab) => tab.link);
  }

  archiveInactive(now: number, hours: number): number {
    const tabs = this.archivable(now, hours);
    for (const tab of tabs) this.host.closeApproved(tab.id);
    return tabs.length;
  }

  applyFreezeSetting(): void {
    for (const tab of this.host.tabs) {
      if (this.options.freezeBackground() && !this.keepsAwake(tab)) this.host.freezer.maybeFreeze(tab);
      else this.host.freezer.unfreeze(tab);
    }
    this.host.changed();
  }

  keepsAwake(tab: Tab): boolean {
    return this.options.keepAwake?.(tab.url) ?? false;
  }
}
