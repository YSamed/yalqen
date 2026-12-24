import type { WebContents } from 'electron';
import { authRedirectExtension } from '../../shared/extension-bridge.js';
import type { ExtensionBridgeHost } from './extension-bridge-host.js';
import type { ExtensionGrants } from './extension-grants.js';
import { watchNavigation } from './extension-navigation.js';
import type { ExtensionReceivers } from './extension-receivers.js';
import type { ExtensionTabs } from './extension-tabs.js';

interface TabEventsContext {
  host: Pick<ExtensionBridgeHost, 'isTab' | 'windowId'>;
  tabs: ExtensionTabs;
  grants: Pick<ExtensionGrants, 'has' | 'seesUrls'>;
  receivers: Pick<ExtensionReceivers, 'each' | 'emit'>;
  shortcut(input: Electron.Input, contents: WebContents): boolean;
  closed(tabId: number): void;
}

// Tells extensions what happens in the tabs: chrome.tabs and chrome.webNavigation events.
export class ExtensionTabEvents {
  private readonly announced = new WeakSet<WebContents>();
  private readonly activeTabs = new Map<number, number>();

  constructor(private readonly context: TabEventsContext) {}

  activated(windowId: number, contents: WebContents): void {
    if (this.activeTabs.get(windowId) === contents.id) return;
    this.activeTabs.set(windowId, contents.id);
    this.context.receivers.emit('tabs.onActivated', [{ tabId: contents.id, windowId }]);
  }

  windowRemoved(id: number): void {
    this.activeTabs.delete(id);
  }

  watch(contents: WebContents): void {
    const { host, tabs, grants, receivers } = this.context;
    tabs.add(contents);
    const isTab = () => !contents.isDestroyed() && host.isTab(contents);
    let lastWindow = -1;
    const updated = (change: Record<string, unknown>, only?: string) => {
      if (!isTab()) return;
      lastWindow = host.windowId(contents);
      this.announce(contents);
      this.update(contents, change, only ?? authRedirectExtension(String(change.url ?? '')) ?? undefined);
    };
    contents.on('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) updated({ status: 'loading', url });
    });
    contents.on('did-redirect-navigation', ({ url, isMainFrame }) => {
      if (isMainFrame) updated({ url });
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) updated({ url });
    });
    contents.on('did-stop-loading', () => updated({ status: 'complete' }));
    contents.on('before-input-event', (event, input) => {
      if (isTab() && this.context.shortcut(input, contents)) event.preventDefault();
    });
    watchNavigation(contents, isTab, (name, event) =>
      receivers.emit(name, [event], (id) => grants.has(id, 'webNavigation')),
    );
    const catchAuthRedirect = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
      const extensionId = event.isMainFrame ? authRedirectExtension(event.url) : null;
      if (!extensionId || !isTab()) return;
      event.preventDefault();
      updated({ url: event.url }, extensionId);
    };
    contents.on('will-navigate', catchAuthRedirect);
    contents.on('will-redirect', catchAuthRedirect);
    contents.once('destroyed', () => {
      tabs.remove(contents);
      this.context.closed(contents.id);
      if (lastWindow === -1) return;
      receivers.emit('tabs.onRemoved', [contents.id, { windowId: lastWindow, isWindowClosing: false }]);
    });
  }

  // shortcut: a tab is announced at its first navigation, since Yalqen attaches it after the contents exist.
  private announce(contents: WebContents): void {
    if (this.announced.has(contents)) return;
    this.announced.add(contents);
    const { receivers, tabs } = this.context;
    receivers.each((extensionId, send) => send('tabs.onCreated', [tabs.describe(contents, extensionId)]));
  }

  private update(contents: WebContents, change: Record<string, unknown>, only?: string): void {
    const { grants, receivers, tabs } = this.context;
    receivers.each((extensionId, send) => {
      if (only && extensionId !== only) return;
      // The auth redirect belongs to the extension that asked for it, even without the tabs permission.
      const seesUrls = extensionId === only || grants.seesUrls(extensionId);
      if (!seesUrls && !('status' in change)) return;
      const visible = seesUrls ? change : { status: change.status };
      send('tabs.onUpdated', [contents.id, visible, tabs.describe(contents, extensionId)]);
    });
  }
}
