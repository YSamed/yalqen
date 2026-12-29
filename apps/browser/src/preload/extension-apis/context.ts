import { GRANTED_KEY, type ExtensionBridgeEvent, type ExtensionWindows } from '../../shared/extension-bridge.js';
import { stringsOf } from '../../shared/untyped.js';

// Yalqen alone provides these, so they work as soon as the user grants them. Of the others Electron must learn first,
// by a reload, or installing them changes more than their own API.
const OWN_PERMISSIONS = [
  'bookmarks',
  'browsingData',
  'contextMenus',
  'cookies',
  'downloads',
  'history',
  'identity',
  'nativeMessaging',
  'notifications',
  'pageCapture',
  'readingList',
  'search',
  'sessions',
  'sidePanel',
  'tabCapture',
  'tabGroups',
  'topSites',
  'webNavigation',
];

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
  requestPermissions(query: unknown): Promise<unknown>;
  silentWebAuthFlow(details: unknown): Promise<string>;
  shortcut(suggested: unknown): string;
  subscribe(event: ExtensionBridgeEvent, dispatch: Dispatch): void;
}

export type Listener = (...args: unknown[]) => void;
type Callback = ((value?: unknown) => void) | undefined;
type Runtime = Record<string, unknown> & {
  id: string;
  dynamicId?: string;
  getManifest(): {
    update_url?: string;
    permissions?: string[];
    host_permissions?: string[];
    optional_permissions?: string[];
    background?: { service_worker?: string };
    [GRANTED_KEY]?: { permissions: string[]; host_permissions: string[] };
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
  const optional = OWN_PERMISSIONS.filter(
    (name) => manifest.optional_permissions?.includes(name) && !permissions.includes(name),
  );
  permissions.push(...optional);

  const withLastError = (error: string | null, run: () => void) => {
    if (error === null) return run();
    const previous = Object.getOwnPropertyDescriptor(runtime, 'lastError');
    try {
      Object.defineProperty(runtime, 'lastError', { value: { message: error }, configurable: true });
    } catch {
      return run();
    }
    try {
      run();
    } finally {
      if (previous) Object.defineProperty(runtime, 'lastError', previous);
      else delete runtime.lastError;
    }
  };
  const settle = <T>(promise: Promise<T>, callback: Callback): Promise<T> | undefined => {
    if (typeof callback !== 'function') return promise;
    promise.then(
      (value) => callback(value),
      (error: Error) => {
        console.error(error);
        withLastError(error.message, callback);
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
    const name = ['tabs', 'permissions', 'runtime', 'webRequest', 'proxy'].find((key) => chromeApi[key] === target);
    const mirror = name ? browserApi[name] : null;
    return mirror && typeof mirror === 'object' && mirror !== target ? (mirror as Record<string, unknown>) : null;
  };
  const define = (target: Record<string, unknown>, key: string, value: unknown) => {
    for (const object of [target, counterpart(target)]) {
      if (object) Object.defineProperty(object, key, { value, configurable: true, enumerable: true, writable: true });
    }
  };

  // Extensions compare their manifest with permissions.getAll to find what the user granted later, so it stays theirs.
  const { [GRANTED_KEY]: granted, ...own } = manifest;
  if (granted)
    define(runtime, 'getManifest', () =>
      structuredClone({
        ...own,
        permissions: own.permissions?.filter((name) => !granted.permissions.includes(name)),
        host_permissions: own.host_permissions?.filter((host) => !granted.host_permissions.includes(host)),
      }),
    );

  const hidden: { permission: string; target: Record<string, unknown>; key: string; value: unknown }[] = [];
  const show = (permissions: unknown) => {
    for (const { permission, target, key, value } of hidden)
      if (stringsOf(permissions).includes(permission)) define(target, key, value);
  };
  /** Takes the installed APIs of optional permissions away until the user grants them. */
  const hideOptional = () => {
    for (const permission of optional) {
      const native = permission === 'nativeMessaging';
      const target = native ? runtime : chromeApi;
      for (const key of native ? ['connectNative', 'sendNativeMessage'] : [permission]) {
        hidden.push({ permission, target, key, value: target[key] });
        for (const object of [target, counterpart(target)]) delete object?.[key];
      }
    }
    api.subscribe('permissions.granted', show);
  };

  return {
    api,
    chromeApi,
    tabs,
    runtime,
    manifest,
    permissions,
    relay,
    withLastError,
    emitter,
    event,
    define,
    show,
    hideOptional,
  };
}
