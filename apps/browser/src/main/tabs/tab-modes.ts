import type { WebContents } from 'electron';
import type { TabId } from '../../shared/types.js';
import { isDevelopmentUrl } from '../../shared/hosts.js';
import { modeFlags, modeOf, type TabMode } from '../../shared/tab-modes.js';
import type { PersistChange } from './persistence.js';
import { liveContents, type Tab } from './tab.js';
import type { TabManagerOptions } from './tab-manager-options.js';
import type { TabManager } from './tabs.js';

interface ModeHost {
  tabs: readonly Tab[];
  find(id: TabId): Tab | undefined;
  active(): Tab | undefined;
  confirmClose(tab: Tab): Promise<boolean>;
  peeksLinks(tab: Tab): boolean;
  destroyView(tab: Tab): void;
  isVisible(tab: Tab): boolean;
  showVisible(): void;
  changed(persist: PersistChange): void;
}

// The modes tabs run in: normal, private and developer. Each has its own session, so a tab that changes its mode
// starts again with a new page.
export class TabModes {
  constructor(
    private readonly manager: Pick<TabManager, 'open'>,
    private readonly options: Pick<
      TabManagerOptions,
      | 'tabModes'
      | 'autoDeveloperMode'
      | 'privateWindow'
      | 'developerWindow'
      | 'webAppScope'
      | 'onPrivateEnded'
      | 'onDeveloperEnded'
      | 'onPeek'
    >,
    private readonly host: ModeHost,
  ) {}

  get hasPrivateTabs(): boolean {
    return this.host.tabs.some((tab) => tab.isPrivate && !tab.developer);
  }

  get hasDeveloperTabs(): boolean {
    return this.host.tabs.some((tab) => tab.developer);
  }

  get enabled(): boolean {
    return this.options.tabModes?.() ?? false;
  }

  get canSwitch(): boolean {
    return this.enabled && !this.options.privateWindow && !this.options.webAppScope;
  }

  get active(): TabMode {
    return this.ofTab(this.host.active());
  }

  ofTab(tab: Tab | undefined): TabMode {
    if (tab) return modeOf(tab);
    if (this.options.developerWindow) return 'developer';
    return this.options.privateWindow ? 'private' : 'normal';
  }

  ofContents(contents: WebContents): TabMode {
    return this.ofTab(this.host.tabs.find((tab) => tab.view?.webContents === contents));
  }

  /** Reports the end of a mode once its last tab is gone. */
  tabLeft(mode: TabMode): void {
    if (mode === 'developer' && !this.hasDeveloperTabs) this.options.onDeveloperEnded?.();
    if (mode === 'private' && !this.hasPrivateTabs) this.options.onPrivateEnded();
  }

  opensInDeveloper(url?: string): boolean {
    return (
      !!url &&
      (this.options.autoDeveloperMode?.() ?? false) &&
      this.canSwitch &&
      /^https?:/i.test(url) &&
      isDevelopmentUrl(url)
    );
  }

  openInActive(url?: string): TabId {
    if (!this.enabled) return this.manager.open(url);
    const { active } = this;
    return this.manager.open(url, modeFlags(active === 'normal' && this.opensInDeveloper(url) ? 'developer' : active));
  }

  openChatLink(url: string): void {
    const tab = this.host.active();
    const switchesMode = tab && modeOf(tab) === 'normal' && this.opensInDeveloper(url);
    if (tab && !switchesMode && this.host.peeksLinks(tab)) this.options.onPeek(url, tab.isPrivate, tab.developer);
    else this.openInActive(url);
  }

  async setMode(id: TabId, mode: TabMode, target?: string): Promise<boolean> {
    const tab = this.host.find(id);
    if (!tab || !this.canSwitch || modeOf(tab) === mode) return false;
    const url = target ?? (liveContents(tab)?.getURL() || tab.url);
    if (tab.pinnedUrl) {
      this.manager.open(url, modeFlags(mode));
      return true;
    }
    if (!(await this.host.confirmClose(tab)) || !this.host.tabs.includes(tab) || modeOf(tab) === mode) return false;
    const previous = modeOf(tab);
    this.host.destroyView(tab);
    Object.assign(tab, modeFlags(mode));
    tab.devToolsOnLoad = mode === 'developer';
    tab.url = url;
    tab.history = null;
    tab.failed = false;
    tab.upgrade = null;
    tab.edited = false;
    tab.interacted = false;
    tab.visitId = null;
    if (this.host.isVisible(tab)) this.host.showVisible();
    this.tabLeft(previous);
    this.host.changed(true);
    return true;
  }
}
