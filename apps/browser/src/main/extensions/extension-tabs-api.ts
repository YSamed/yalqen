import type { Session, WebContents } from 'electron';
import { chromeWindow, extensionTabUrl, urlMatchesPattern } from '../../shared/extension-bridge.js';
import { listOf, objectOf } from '../../shared/untyped.js';
import type { ExtensionBridgeHost, ExtensionCaller, ExtensionTabControl } from './extension-bridge-host.js';
import type { ExtensionCaptures } from './extension-captures.js';
import { optionsPage, type Manifest } from './extension-manifest.js';
import type { ExtensionTabGroups } from './extension-tab-groups.js';
import type { ExtensionTabs } from './extension-tabs.js';

export class ExtensionTabsApi {
  // The style sheets extensions added to the page a tab shows now, by extension, origin and text.
  private readonly styles = new WeakMap<WebContents, Map<string, string>>();

  constructor(
    private readonly session: Session,
    private readonly host: ExtensionBridgeHost,
    private readonly tabs: ExtensionTabs,
    private readonly groups: Pick<ExtensionTabGroups, 'call'>,
    private readonly captures: Pick<ExtensionCaptures, 'visibleTab' | 'mayChange'>,
  ) {}

  // Electron's own tabs.query also lists extension popups and side panels, so a popup asking for the active tab gets itself.
  query(extensionId: string, raw: unknown, caller?: WebContents): Record<string, unknown>[] {
    const query = objectOf(raw);
    const lastFocused = this.tabs.currentWindow();
    const current = this.tabs.currentWindow(caller);
    const patterns = typeof query.url === 'string' ? [query.url] : Array.isArray(query.url) ? query.url : null;
    return this.tabs
      .list()
      .filter((contents) => {
        const windowId = this.host.windowId(contents);
        if (typeof query.active === 'boolean' && this.host.isActive(contents) !== query.active) return false;
        if (typeof query.highlighted === 'boolean' && this.host.isActive(contents) !== query.highlighted) return false;
        if (typeof query.currentWindow === 'boolean' && (windowId === current) !== query.currentWindow) return false;
        if (typeof query.lastFocusedWindow === 'boolean' && (windowId === lastFocused) !== query.lastFocusedWindow)
          return false;
        if (typeof query.windowId === 'number' && windowId !== (query.windowId === -2 ? current : query.windowId))
          return false;
        if (typeof query.audible === 'boolean' && contents.isCurrentlyAudible() !== query.audible) return false;
        if (typeof query.muted === 'boolean' && contents.isAudioMuted() !== query.muted) return false;
        if (typeof query.status === 'string' && (contents.isLoading() ? 'loading' : 'complete') !== query.status)
          return false;
        return (
          !patterns ||
          patterns.some((pattern) => typeof pattern === 'string' && urlMatchesPattern(pattern, contents.getURL()))
        );
      })
      .map((contents) => this.tabs.describe(contents, extensionId));
  }

  call(extensionId: string, method: unknown, raw: unknown, caller: ExtensionCaller): unknown {
    const args = listOf(raw);
    if (method === 'openOptionsPage') return this.openOptionsPage(extensionId, caller);
    if (method === 'captureVisibleTab') return this.captures.visibleTab(extensionId, args, caller.contents);
    if (typeof method === 'string' && (method.startsWith('group') || method === 'ungroup'))
      return this.groups.call(extensionId, method, args, caller.contents);
    if (method === 'highlight') return this.highlight(args[0], caller);
    if (method === 'move' && Array.isArray(args[0])) return this.moveAll(extensionId, args[0], args[1], caller);

    const objectFirst = method === 'update' && typeof args[0] === 'object' && args[0] !== null;
    const contents = this.tabs.target(objectFirst || args[0] === undefined ? null : args[0], caller.contents);
    const control = this.host.tabControl?.(contents) ?? null;
    switch (method) {
      case 'get':
        return this.tabs.describe(contents, extensionId);
      case 'update':
        return this.update(extensionId, contents, control, objectOf(objectFirst ? args[0] : args[1]));
      case 'move':
        return this.move(extensionId, contents, control, objectOf(args[1]).index);
      case 'duplicate': {
        const copy = control?.duplicate();
        if (!copy) throw new Error(`Cannot duplicate tab: ${contents.id}.`);
        return this.tabs.describe(copy, extensionId);
      }
      case 'discard': {
        const before = this.tabs.describe(contents, extensionId);
        if (!control?.discard()) throw new Error(`Cannot discard tab with id: ${contents.id}.`);
        // shortcut: Yalqen drops the page of a discarded tab, so the tab is reported once with its old id.
        return { ...before, discarded: true, active: false };
      }
      case 'goBack':
      case 'goForward':
        return this.travel(contents, method);
      case 'insertCSS':
      case 'removeCSS':
        return this.style(extensionId, contents, method, objectOf(args[1]));
    }
    throw new Error(`Unsupported tabs method: ${String(method)}`);
  }

  private async style(
    extensionId: string,
    contents: WebContents,
    method: 'insertCSS' | 'removeCSS',
    { code, cssOrigin: origin }: Record<string, unknown>,
  ): Promise<void> {
    if (!this.captures.mayChange(extensionId, contents)) throw new Error('Cannot access contents of the page.');
    if (typeof code !== 'string') throw new Error('Missing the css code.');
    const cssOrigin = origin === 'user' ? 'user' : 'author';
    const name = `${extensionId} ${cssOrigin} ${code}`;
    let styles = this.styles.get(contents);
    if (method === 'removeCSS') {
      const key = styles?.get(name);
      styles?.delete(name);
      if (key) await contents.removeInsertedCSS(key);
      return;
    }
    if (!styles) {
      styles = new Map();
      this.styles.set(contents, styles);
      contents.once('did-navigate', () => this.styles.delete(contents));
    }
    styles.set(name, await contents.insertCSS(code, { cssOrigin }));
  }

  private openOptionsPage(extensionId: string, { worker }: ExtensionCaller): undefined {
    const extension = this.session.extensions.getExtension(extensionId);
    const page = extension && optionsPage(extension.manifest as Manifest);
    if (!page) throw new Error('Could not create an options page.');
    const url = new URL(page, extension.url).href;
    const open = this.tabs.list().find((contents) => contents.getURL() === url);
    if (open) this.host.tabControl?.(open)?.activate();
    else this.tabs.open(extensionId, { url, active: true }, worker);
    return undefined;
  }

  private highlight(options: unknown, caller: ExtensionCaller): unknown {
    const { tabs, windowId } = objectOf(options);
    const index: unknown = Array.isArray(tabs) ? tabs[0] : tabs;
    const window = typeof windowId === 'number' ? windowId : this.tabs.currentWindow(caller.contents);
    const target = this.tabs
      .list()
      .find((contents) => this.host.windowId(contents) === window && this.host.tabControl?.(contents)?.index === index);
    if (!target) throw new Error(`No tab at index: ${String(index)}.`);
    this.host.tabControl?.(target)?.activate();
    return chromeWindow(this.host.windows().find(({ id }) => id === window) ?? { id: window!, focused: true });
  }

  private moveAll(extensionId: string, ids: unknown[], properties: unknown, caller: ExtensionCaller): unknown[] {
    const { index } = objectOf(properties);
    return ids.map((id, offset) =>
      this.call(
        extensionId,
        'move',
        [id, { index: typeof index === 'number' && index !== -1 ? index + offset : index }],
        caller,
      ),
    );
  }

  private move(extensionId: string, contents: WebContents, control: ExtensionTabControl | null, index: unknown) {
    if (typeof index !== 'number') throw new Error('Move needs an index.');
    control?.move(index === -1 ? Number.MAX_SAFE_INTEGER : index);
    return this.tabs.describe(contents, extensionId);
  }

  private update(
    extensionId: string,
    contents: WebContents,
    control: ExtensionTabControl | null,
    properties: Record<string, unknown>,
  ): unknown {
    const url = extensionTabUrl(properties.url, extensionId);
    if (url) contents.loadURL(url).catch(() => {});
    if (properties.active === true || properties.highlighted === true) control?.activate();
    if (typeof properties.pinned === 'boolean') control?.setPinned(properties.pinned);
    if (typeof properties.muted === 'boolean') {
      if (control) control.setMuted(properties.muted);
      else contents.setAudioMuted(properties.muted);
    }
    return this.tabs.describe(contents, extensionId);
  }

  private travel({ navigationHistory: history }: WebContents, method: 'goBack' | 'goForward'): undefined {
    if (method === 'goBack' ? !history.canGoBack() : !history.canGoForward())
      throw new Error('Cannot find a next page in history.');
    history[method]();
    return undefined;
  }
}
