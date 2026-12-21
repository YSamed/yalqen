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
  shortcut(suggested: unknown): string;
  subscribe(event: ExtensionBridgeEvent, dispatch: Dispatch): void;
}

export type Listener = (...args: unknown[]) => void;
export type Callback = ((value?: unknown) => void) | undefined;

export type ApiContext = NonNullable<ReturnType<typeof createApiContext>>;

export function createApiContext(api: Bridge) {
  const chromeApi = (globalThis as { chrome?: Record<string, unknown> }).chrome;
  const tabs = chromeApi?.tabs as Record<string, unknown> | undefined;
  const runtime = chromeApi?.runtime as
    | {
        id: string;
        dynamicId?: string;
        getManifest(): {
          update_url?: string;
          permissions?: string[];
          optional_permissions?: string[];
          commands?: Record<string, { description?: string; suggested_key?: unknown }>;
        };
      }
    | undefined;
  if (!chromeApi || !tabs || !runtime) return;
  const manifestPermissions = runtime.getManifest().permissions ?? [];
  // Matches the bridge, which treats an optional privacy permission as granted.
  const permissions = (runtime.getManifest().optional_permissions ?? []).includes('privacy')
    ? [...new Set([...manifestPermissions, 'privacy'])]
    : manifestPermissions;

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
  const lastArgument = (args: unknown[]) => args.find((arg) => typeof arg === 'function') as Callback;
  const event = (name?: ExtensionBridgeEvent) => {
    const listeners = new Set<Listener>();
    if (name) {
      api.subscribe(name, (...args) => {
        for (const listener of [...listeners]) {
          try {
            listener(...args);
          } catch (error) {
            console.error(error);
          }
        }
      });
    }
    return {
      addListener: (listener: Listener) => void listeners.add(listener),
      removeListener: (listener: Listener) => void listeners.delete(listener),
      hasListener: (listener: Listener) => listeners.has(listener),
      hasListeners: () => listeners.size > 0,
    };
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
  const define = (target: Record<string, unknown>, key: string, value: unknown) => {
    for (const object of [target, counterpart(target)]) {
      if (object) Object.defineProperty(object, key, { value, configurable: true, enumerable: true, writable: true });
    }
  };

  return { api, chromeApi, tabs, runtime, permissions, settle, lastArgument, event, define };
}
