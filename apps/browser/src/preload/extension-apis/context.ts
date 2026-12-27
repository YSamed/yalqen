import type { ExtensionBridgeEvent, ExtensionWindows } from '../../shared/extension-bridge.js';

export type Dispatch = (...args: unknown[]) => void;

export interface Bridge {
  createTab(properties: unknown): Promise<unknown>;
  removeTabs(ids: unknown): Promise<void>;
  currentTab(): Promise<unknown>;
  cookies(method: string, details: unknown): Promise<unknown>;
  windows(): Promise<ExtensionWindows>;
  contextMenus(method: string, args: unknown[]): Promise<void>;
  notifications(method: string, args: unknown[]): Promise<unknown>;
  library(namespace: string, method: string, args: unknown[]): Promise<unknown>;
  sidePanel(method: string, args: unknown[]): Promise<unknown>;
  action(method: string, args: unknown[]): Promise<unknown>;
  netRequest(method: string, args: unknown[]): Promise<unknown>;
  frames(tabId: unknown): Promise<{ frameId: number }[] | null>;
  queryTabs(query: unknown): Promise<unknown[]>;
  contexts(filter: unknown): Promise<unknown[]>;
  windowCall(method: string, args: unknown[]): Promise<unknown>;
  nativeMessaging(method: string, args: unknown[]): Promise<unknown>;
  tabCall(method: string, args: unknown[]): Promise<unknown>;
  userScripts(method: string, args: unknown[]): Promise<unknown>;
  debuggerCall(method: string, args: unknown[]): Promise<unknown>;
  omnibox(method: string, args: unknown[]): Promise<unknown>;
  browserCall(namespace: string, method: string, args: unknown[]): Promise<unknown>;
  silentWebAuthFlow(details: unknown): Promise<string>;
  webRequest(method: string, args: unknown[]): Promise<unknown>;
  shortcut(suggested: unknown): string;
  subscribe(event: ExtensionBridgeEvent, dispatch: Dispatch): void;
}

export type Listener = (...args: unknown[]) => void;
type Callback = ((value?: unknown) => void) | undefined;
type Runtime = Record<string, unknown> & {
  id: string;
  dynamicId?: string;
  getManifest(): {
    manifest_version?: number;
    page_action?: unknown;
    update_url?: string;
    permissions?: string[];
    optional_permissions?: string[];
    commands?: Record<string, { description?: string; suggested_key?: unknown }>;
    omnibox?: { keyword?: unknown };
  };
};

export type ApiContext = NonNullable<ReturnType<typeof createApiContext>>;

export function createApiContext(api: Bridge) {
  const chromeApi = (globalThis as { chrome?: Record<string, unknown> }).chrome;
  const tabs = chromeApi?.tabs as Record<string, unknown> | undefined;
  const runtime = chromeApi?.runtime as Runtime | undefined;
  if (!chromeApi || !tabs || !runtime) return;
  const manifest = runtime.getManifest();
  const permissions = [...(manifest.permissions ?? [])];
  // Matches the bridge, which treats an optional privacy permission as granted.
  if (manifest.optional_permissions?.includes('privacy')) permissions.push('privacy');

  const settle = <T>(promise: Promise<T>, callback: Callback): Promise<T> | undefined => {
    if (typeof callback !== 'function') return promise;
    promise.then(
      (value) => callback(value),
      (error: unknown) => {
        console.error(error);
        callback();
      },
    );
    return undefined;
  };
  // Every API call answers through a promise or a callback, and a callback cannot cross the bridge.
  const relay =
    <T>(send: (args: unknown[]) => Promise<T>) =>
    (...args: unknown[]) =>
      settle(
        send(args.filter((arg) => typeof arg !== 'function')),
        args.find((arg) => typeof arg === 'function') as Callback,
      );
  const emitter = () => {
    const listeners = new Set<Listener>();
    return {
      event: {
        addListener: (listener: Listener) => void listeners.add(listener),
        removeListener: (listener: Listener) => void listeners.delete(listener),
        hasListener: (listener: Listener) => listeners.has(listener),
        hasListeners: () => listeners.size > 0,
      },
      fire: (...args: unknown[]) => {
        for (const listener of [...listeners]) {
          try {
            listener(...args);
          } catch (error) {
            console.error(error);
          }
        }
      },
    };
  };
  const event = (name?: ExtensionBridgeEvent) => {
    const { event, fire } = emitter();
    if (name) api.subscribe(name, fire);
    return event;
  };
  // Extensions such as uBlock Origin Lite read `self.browser || self.chrome`, and Electron defines both.
  const browserApi = (globalThis as { browser?: Record<string, unknown> }).browser;
  const counterpart = (target: Record<string, unknown>): Record<string, unknown> | null => {
    if (!browserApi || browserApi === chromeApi) return null;
    if (target === chromeApi) return browserApi;
    const name = ['tabs', 'permissions', 'runtime'].find((key) => chromeApi[key] === target);
    const mirror = name ? browserApi[name] : null;
    return mirror && typeof mirror === 'object' && mirror !== target ? (mirror as Record<string, unknown>) : null;
  };
  // What this page got beyond Chromium's own APIs, for the frames that no preload reaches.
  const defined: [target: Record<string, unknown>, key: string, value: unknown][] = [];
  const define = (target: Record<string, unknown>, key: string, value: unknown) => {
    defined.push([target, key, value]);
    for (const object of [target, counterpart(target)]) {
      if (object) Object.defineProperty(object, key, { value, configurable: true, enumerable: true, writable: true });
    }
  };

  return { api, chromeApi, tabs, runtime, manifest, permissions, relay, emitter, event, define, defined };
}
