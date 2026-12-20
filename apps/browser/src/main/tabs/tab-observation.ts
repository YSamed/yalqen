import type { WebContents } from 'electron';
import type { RequestRule, TabId } from '../../shared/types.js';
import type { HeaderValue, PausedRequest } from '../devtools/request-rules.js';
import { newTraceparent } from '../agent-bridge/tracing.js';
import { liveContents, type Tab } from './tab.js';
import { observeTab, unobserveTab } from './tab-agent.js';
import { highlightSelector } from './tab-picker.js';
import { playwrightTest } from '../agent-bridge/playwright.js';
import type { TabManagerOptions } from './tab-manager-options.js';

interface ObservationHost {
  tabs: readonly Tab[];
  active(): Tab | undefined;
  find(id: TabId): Tab | undefined;
  activate(id: TabId): void;
  changed(): void;
  applyOverrides(tab: Tab, contents: WebContents): Promise<void>;
}

export class TabObservation {
  constructor(
    private readonly options: Pick<TabManagerOptions, 'agentTracing' | 'agentScope'>,
    private readonly host: ObservationHost,
  ) {}

  syncAgent(): void {
    for (const tab of this.host.tabs) this.syncAgentFor(tab, tab.url);
  }

  observedTabs(): Tab[] {
    return this.host.tabs.filter((tab) => tab.agent && liveContents(tab));
  }

  observedTab(id: TabId): { tab: Tab; contents: WebContents } | null {
    const tab = this.host.find(id);
    const contents = liveContents(tab);
    return tab?.agent && contents ? { tab, contents } : null;
  }

  async highlightSelection(selectionId: string): Promise<boolean> {
    for (const tab of this.observedTabs()) {
      const selection = [...(tab.agent?.selections.values() ?? [])].find((item) => item.id === selectionId);
      const contents = liveContents(tab);
      if (!selection || !contents) continue;
      this.host.activate(tab.id);
      return highlightSelector(contents, selection.selector);
    }
    return false;
  }

  async setAgentRules(id: TabId, rules: RequestRule[]): Promise<void> {
    const found = this.observedTab(id);
    if (!found?.tab.agent) return;
    found.tab.agent.rules = rules;
    await this.host.applyOverrides(found.tab, found.contents);
    this.host.changed();
  }

  agentPlaywrightTest(episodeId: string): string | null {
    const tab = this.host.active();
    const episode = tab?.agent?.timeline.episodes.values().find((item) => item.id === episodeId);
    return tab && episode ? playwrightTest(episode, tab.url) : null;
  }

  markAgentRead(id: TabId): void {
    const tab = this.host.find(id);
    if (!tab) return;
    tab.agentReadAt = Date.now();
    this.host.changed();
  }

  traceHeaders(tab: Tab, paused: PausedRequest): HeaderValue[] {
    if (!tab.agent || !this.options.agentTracing()) return [];
    if (paused.resourceType !== 'Fetch' && paused.resourceType !== 'XHR') return [];
    if (!isSameOrigin(paused.request.url, tab.url)) return [];
    const { traceId, header } = newTraceparent();
    tab.agent.traceRequest(traceId, paused.networkId ?? paused.requestId);
    return [{ name: 'traceparent', value: header }];
  }

  syncAgentFor(tab: Tab, url: string): void {
    const contents = liveContents(tab);
    if (!contents) return;
    const inScope = this.options.agentScope({ url, isPrivate: tab.isPrivate && !tab.developer });
    if (inScope === (tab.agent !== null)) return;
    const done = inScope ? observeTab(tab, contents) : unobserveTab(tab, contents);
    this.host.changed();
    void done.then(() => this.host.changed());
  }
}

function isSameOrigin(url: string, pageUrl: string): boolean {
  try {
    return new URL(url).origin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}
