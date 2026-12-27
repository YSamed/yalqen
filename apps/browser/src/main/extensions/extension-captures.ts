import { webContents as allWebContents, type Session, type WebContents } from 'electron';
import { extensionIdOf } from '../../shared/extension-bridge.js';
import { objectOf } from '../../shared/untyped.js';
import { pageMhtml } from './browser-apis.js';
import { debuggableUrl } from './debugger-policy.js';
import type { ExtensionBridgeHost } from './extension-bridge-host.js';
import { hostPermitted } from './extension-cookies.js';
import type { ExtensionGrants } from './extension-grants.js';
import type { ExtensionTabs } from './extension-tabs.js';

const pageOrigin = (url: string): string => (URL.canParse(url) ? new URL(url).origin : url);

// Pictures, archives and streams of a page, and the pages the user invoked an extension on.
export class ExtensionCaptures {
  private readonly invokedTabs = new Map<string, Map<number, string>>();

  constructor(
    private readonly session: Session,
    private readonly host: Pick<ExtensionBridgeHost, 'isTab'>,
    private readonly tabs: Pick<ExtensionTabs, 'active' | 'currentWindow' | 'target'>,
    private readonly grants: Pick<ExtensionGrants, 'of'>,
  ) {}

  // Chrome's activeTab: the user invoked the extension on this page, until the tab leaves the page's origin.
  invoked(extensionId: string, contents: WebContents | null): void {
    if (!contents || contents.isDestroyed() || contents.session !== this.session || !this.host.isTab(contents)) return;
    const tabs = this.invokedTabs.get(extensionId) ?? new Map<number, string>();
    tabs.set(contents.id, pageOrigin(contents.getURL()));
    this.invokedTabs.set(extensionId, tabs);
  }

  forget(extensionId: string): void {
    this.invokedTabs.delete(extensionId);
  }

  private wasInvoked(extensionId: string, contents: WebContents): boolean {
    const origin = this.invokedTabs.get(extensionId)?.get(contents.id);
    return origin !== undefined && origin === pageOrigin(contents.getURL());
  }

  /** Whether the extension may change this page: by its host permissions, or because the user invoked it there. */
  mayChange(extensionId: string, contents: WebContents): boolean {
    const { permissions, hosts } = this.grants.of(extensionId);
    return (
      hostPermitted(hosts, contents.getURL()) ||
      (permissions.includes('activeTab') && this.wasInvoked(extensionId, contents))
    );
  }

  async visibleTab(extensionId: string, args: unknown[], caller?: WebContents): Promise<string> {
    const { permissions, hosts } = this.grants.of(extensionId);
    // shortcut: activeTab counts at any time, while Chrome grants it only after the user invokes the extension.
    if (!permissions.includes('activeTab') && !hosts.includes('<all_urls>'))
      throw new Error("Either the '<all_urls>' or 'activeTab' permission is required.");
    const [first, second] = args;
    const options = objectOf(typeof first === 'object' && first !== null ? first : second);
    const window = typeof first === 'number' && first !== -2 ? first : this.tabs.currentWindow(caller);
    const image = await this.tabs.active(window).capturePage();
    if (options.format === 'png') return image.toDataURL();
    const quality = typeof options.quality === 'number' ? Math.max(0, Math.min(100, options.quality)) : 92;
    return `data:image/jpeg;base64,${image.toJPEG(quality).toString('base64')}`;
  }

  mhtml(extensionId: string, details: unknown): Promise<Uint8Array> {
    const { tabId } = objectOf(details);
    if (typeof tabId !== 'number') throw new Error('A tabId is required.');
    const contents = this.tabs.target(tabId);
    const url = contents.getURL();
    const { permissions, hosts } = this.grants.of(extensionId);
    // shortcut: activeTab counts at any time, as in visibleTab.
    if (!/^https?:/i.test(url) || (!hostPermitted(hosts, url) && !permissions.includes('activeTab')))
      throw new Error('Cannot access contents of the page.');
    return pageMhtml(contents);
  }

  streamId(extensionId: string, options: unknown, caller?: WebContents): string {
    const { targetTabId, consumerTabId } = objectOf(options);
    const target = this.tabs.target(targetTabId, caller);
    if (!debuggableUrl(target.getURL()) || !this.wasInvoked(extensionId, target))
      throw new Error('Extension has not been invoked for the current page (see activeTab permission).');
    // The id works once and only in the page it was made for, so a worker's id goes to its offscreen document.
    const consumer =
      consumerTabId !== undefined
        ? this.tabs.target(consumerTabId)
        : caller && extensionIdOf(caller.getURL()) === extensionId
          ? caller
          : allWebContents
              .getAllWebContents()
              .find(
                (contents) =>
                  !contents.isDestroyed() &&
                  contents.getType() === 'remote' &&
                  extensionIdOf(contents.getURL()) === extensionId,
              );
    if (!consumer) throw new Error('No offscreen document to receive the stream.');
    return target.getMediaSourceId(consumer);
  }
}
