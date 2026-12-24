import type { ServiceWorkerMain, WebContents } from 'electron';
import { chromeWindow, extensionTabUrl, type ExtensionWindows } from '../../shared/extension-bridge.js';
import { listOf, objectOf } from '../../shared/untyped.js';
import type { ExtensionBridgeHost } from './extension-bridge-host.js';
import type { ExtensionTabs } from './extension-tabs.js';

export class ExtensionWindowsApi {
  constructor(
    private readonly host: ExtensionBridgeHost,
    private readonly tabs: Pick<ExtensionTabs, 'open'>,
  ) {}

  list(caller?: WebContents): ExtensionWindows {
    return {
      currentId: caller ? this.host.windowId(caller) : null,
      windows: this.host.windows().map(chromeWindow),
    };
  }

  call(extensionId: string, method: unknown, raw: unknown, worker?: ServiceWorkerMain): unknown {
    const [first, changes] = listOf(raw);
    if (method === 'create') return this.create(extensionId, objectOf(first), worker);
    const state = this.stateOf(first);
    if (typeof first !== 'number' || !state) throw new Error(`No window with id: ${String(first)}.`);
    if (method === 'update') {
      if (objectOf(changes).focused === true) this.host.focusWindow(first);
      return chromeWindow(this.stateOf(first)!);
    }
    if (method === 'remove') {
      if (!this.host.removeWindow(first)) throw new Error('Only windows an extension opened can be closed.');
      return undefined;
    }
    throw new Error('Unsupported windows method');
  }

  private stateOf(id: unknown) {
    return this.host.windows().find((window) => window.id === id);
  }

  private create(extensionId: string, options: Record<string, unknown>, worker?: ServiceWorkerMain): unknown {
    const url: unknown = Array.isArray(options.url) ? options.url[0] : options.url;
    if (options.type === 'popup' || options.type === 'panel') {
      const target = extensionTabUrl(url, extensionId);
      if (!target) throw new Error('A popup window needs a url');
      return { ...chromeWindow(this.host.openPopupWindow(target, options)), tabs: [] };
    }
    const tab = this.tabs.open(extensionId, { url, active: true }, worker) as { windowId: number };
    return { ...chromeWindow(this.stateOf(tab.windowId) ?? { id: tab.windowId, focused: true }), tabs: [tab] };
  }
}
