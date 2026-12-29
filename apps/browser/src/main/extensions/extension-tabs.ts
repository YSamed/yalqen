import type { ServiceWorkerMain, WebContents } from 'electron';
import { extensionTabUrl } from '../../shared/extension-bridge.js';
import { objectOf } from '../../shared/untyped.js';
import type { ExtensionBridgeHost } from './extension-bridge-host.js';
import { hostPermitted } from './extension-cookies.js';
import type { ExtensionGrants } from './extension-grants.js';

// The pages extensions know as tabs. The id of a tab is the id of its web contents.
export class ExtensionTabs {
  private readonly watched = new Set<WebContents>();
  private readonly keepAlive = new Map<number, () => void>();

  constructor(
    private readonly host: ExtensionBridgeHost,
    private readonly grants: Pick<ExtensionGrants, 'of' | 'seesUrls'>,
    private readonly groupId: (windowId: number, name: string) => number,
    private readonly wasInvoked: (extensionId: string, contents: WebContents) => boolean,
  ) {}

  add(contents: WebContents): void {
    this.watched.add(contents);
  }

  remove(contents: WebContents): void {
    this.watched.delete(contents);
    this.keepAlive.get(contents.id)?.();
    this.keepAlive.delete(contents.id);
  }

  /** Every living page of the session, also popups, side panels and offscreen documents. */
  pages(): WebContents[] {
    return [...this.watched].filter((contents) => !contents.isDestroyed());
  }

  list(): WebContents[] {
    return this.pages().filter((contents) => this.host.isTab(contents));
  }

  byId(id: number): WebContents | null {
    return this.list().find((contents) => contents.id === id) ?? null;
  }

  active(windowId: number | undefined): WebContents {
    const active = this.list().find(
      (contents) => this.host.windowId(contents) === windowId && this.host.isActive(contents),
    );
    if (!active) throw new Error('No active tab.');
    return active;
  }

  currentWindow(caller?: WebContents): number | undefined {
    const windows = this.host.windows();
    const callerWindow = caller ? this.host.windowId(caller) : null;
    if (windows.some(({ id }) => id === callerWindow)) return callerWindow!;
    return (windows.find((window) => window.focused) ?? windows[0])?.id;
  }

  target(id: unknown, caller?: WebContents): WebContents {
    if (id !== null && id !== undefined) {
      // A popup window's page is a tab to extensions too, though it is not in Yalqen's tab strip.
      const contents = this.pages().find(
        (candidate) => candidate.id === id && (this.host.isTab(candidate) || this.host.viewType(candidate) === 'TAB'),
      );
      if (!contents) throw new Error(`No tab with id: ${String(id)}.`);
      return contents;
    }
    if (caller && this.host.isTab(caller)) return caller;
    return this.active(this.currentWindow(caller));
  }

  open(extensionId: string, properties: unknown, worker?: ServiceWorkerMain): Record<string, unknown> {
    const { url, active } = objectOf(properties);
    const contents = this.host.open(extensionTabUrl(url, extensionId), active !== false);
    if (!contents) throw new Error('No browser window to open the tab in');
    if (worker && !worker.isDestroyed()) this.keepAlive.set(contents.id, worker.startTask().end);
    return this.describe(contents, extensionId);
  }

  close(ids: unknown): void {
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const contents = typeof id === 'number' ? this.byId(id) : null;
      if (!contents || !this.host.close(contents)) throw new Error(`No tab with id: ${String(id)}`);
    }
  }

  /** The chrome.tabs.Tab of a page, as this extension may see it. */
  describe(contents: WebContents, extensionId: string): Record<string, unknown> {
    const control = this.host.tabControl?.(contents) ?? null;
    return {
      id: contents.id,
      windowId: this.host.windowId(contents),
      index: control?.index ?? -1,
      active: this.host.isActive(contents),
      highlighted: this.host.isActive(contents),
      pinned: control?.pinned ?? false,
      groupId: control?.group ? this.groupId(this.host.windowId(contents), control.group) : -1,
      audible: contents.isCurrentlyAudible(),
      mutedInfo: { muted: control?.muted ?? contents.isAudioMuted() },
      incognito: false,
      discarded: false,
      autoDiscardable: true,
      status: contents.isLoading() ? 'loading' : 'complete',
      ...(this.seesPage(extensionId, contents) ? { url: contents.getURL(), title: contents.getTitle() } : {}),
    };
  }

  // Chrome also names a page to an extension that may run on it, or that the user just used there.
  private seesPage(extensionId: string, contents: WebContents): boolean {
    const { permissions, hosts } = this.grants.of(extensionId);
    return (
      this.grants.seesUrls(extensionId) ||
      hostPermitted(hosts, contents.getURL()) ||
      (permissions.includes('activeTab') && this.wasInvoked(extensionId, contents))
    );
  }

  describeTab(contents: WebContents | null, extensionId: string): Record<string, unknown> | undefined {
    return contents && this.host.isTab(contents) ? this.describe(contents, extensionId) : undefined;
  }
}
