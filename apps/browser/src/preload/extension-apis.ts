import { contextBridge, ipcRenderer } from 'electron';
import {
  ExtensionBridgeChannel,
  type ExtensionBridgeEvent,
  type ExtensionWindows,
  suggestedShortcut,
} from '../shared/extension-bridge.js';

type Dispatch = (...args: unknown[]) => void;

interface Bridge {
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

const dispatchers = new Map<ExtensionBridgeEvent, Dispatch>();
ipcRenderer.on(ExtensionBridgeChannel.event, (_event, name: ExtensionBridgeEvent, args: unknown[]) => {
  dispatchers.get(name)?.(...args);
});

const rethrowPlain = (error: Error): never => {
  throw new Error(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
};

const bridge: Bridge = {
  createTab: (properties) => ipcRenderer.invoke(ExtensionBridgeChannel.createTab, properties),
  removeTabs: (ids) => ipcRenderer.invoke(ExtensionBridgeChannel.removeTabs, ids),
  currentTab: () => ipcRenderer.invoke(ExtensionBridgeChannel.currentTab),
  cookies: (method, details) => ipcRenderer.invoke(ExtensionBridgeChannel.cookies, method, details),
  windows: () => ipcRenderer.invoke(ExtensionBridgeChannel.windows),
  contextMenus: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.contextMenus, method, args),
  notifications: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.notifications, method, args),
  library: (namespace, method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.library, namespace, method, args),
  sidePanel: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.sidePanel, method, args),
  action: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.action, method, args),
  netRequest: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.netRequest, method, args),
  frames: (tabId) => ipcRenderer.invoke(ExtensionBridgeChannel.frames, tabId),
  queryTabs: (query) => ipcRenderer.invoke(ExtensionBridgeChannel.queryTabs, query),
  contexts: (filter) => ipcRenderer.invoke(ExtensionBridgeChannel.contexts, filter),
  windowCall: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.windowCall, method, args),
  omnibox: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.omnibox, method, args).catch(rethrowPlain),
  browserCall: (namespace, method, args) =>
    ipcRenderer.invoke(ExtensionBridgeChannel.browserCall, namespace, method, args).catch(rethrowPlain),
  debuggerCall: (method, args) =>
    ipcRenderer.invoke(ExtensionBridgeChannel.debuggerCall, method, args).catch(rethrowPlain),
  userScripts: (method, args) =>
    ipcRenderer.invoke(ExtensionBridgeChannel.userScripts, method, args).catch(rethrowPlain),
  tabCall: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.tabCall, method, args).catch(rethrowPlain),
  nativeMessaging: (method, args) =>
    ipcRenderer.invoke(ExtensionBridgeChannel.nativeMessaging, method, args).catch(rethrowPlain),
  silentWebAuthFlow: (details) => ipcRenderer.invoke(ExtensionBridgeChannel.webAuthFlow, details).catch(rethrowPlain),
  shortcut: (suggested) => suggestedShortcut(suggested, globalThis.process?.platform ?? ''),
  subscribe: (event, dispatch) => {
    dispatchers.set(event, dispatch);
  },
};

function installExtensionApis(api: Bridge): void {
  type Listener = (...args: unknown[]) => void;
  type Callback = ((value?: unknown) => void) | undefined;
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

  define(tabs, 'create', (properties: unknown, callback: Callback) =>
    settle(api.createTab(properties ?? {}), callback),
  );
  define(tabs, 'remove', (ids: unknown, callback: Callback) => settle(api.removeTabs(ids), callback));
  define(tabs, 'query', (query: unknown, callback: Callback) => settle(api.queryTabs(query), callback));
  define(tabs, 'getCurrent', (callback: Callback) => settle(api.currentTab(), callback));
  const tabUpdated = event('tabs.onUpdated');
  const tabRemoved = event('tabs.onRemoved');
  define(tabs, 'onUpdated', tabUpdated);
  define(tabs, 'onRemoved', tabRemoved);
  define(tabs, 'onCreated', event('tabs.onCreated'));
  define(tabs, 'onActivated', event('tabs.onActivated'));
  // Electron's own tabs.get and tabs.update know nothing of Yalqen's tab strip (index, pinned, activation).
  const tabCall =
    (method: string) =>
    (...args: unknown[]) =>
      settle(
        api.tabCall(
          method,
          args.filter((arg) => typeof arg !== 'function'),
        ),
        lastArgument(args),
      );
  for (const method of [
    'get',
    'update',
    'move',
    'duplicate',
    'discard',
    'highlight',
    'goBack',
    'goForward',
    'captureVisibleTab',
  ])
    define(tabs, method, tabCall(method));
  define(runtime as unknown as Record<string, unknown>, 'openOptionsPage', tabCall('openOptionsPage'));
  define(runtime as unknown as Record<string, unknown>, 'onInstalled', event('runtime.onInstalled'));
  type ExternalListener = (message: unknown, sender: { tab?: { url?: string } }, sendResponse: unknown) => unknown;
  type NativeEvent = Record<'addListener' | 'removeListener' | 'hasListener', (listener: ExternalListener) => unknown>;
  const messageExternal = (runtime as unknown as { onMessageExternal?: NativeEvent }).onMessageExternal;
  if (messageExternal) {
    // Electron reports a page framed by a side panel or popup as sent from a tab; Chrome sends no tab there, and
    // Claude's panel leaves out the account when it sees one.
    // shortcut: any tab showing an extension page counts as such a host, also an options page opened in a real tab.
    const wrappers = new WeakMap<ExternalListener, ExternalListener>();
    const wrap = (listener: ExternalListener) => {
      let wrapper = wrappers.get(listener);
      if (!wrapper) {
        wrapper = (message, sender, sendResponse) => {
          if (!sender?.tab?.url?.startsWith('chrome-extension://')) return listener(message, sender, sendResponse);
          const { tab: _extensionHost, ...frameSender } = sender;
          return listener(message, frameSender, sendResponse);
        };
        wrappers.set(listener, wrapper);
      }
      return wrapper;
    };
    const native = {
      add: messageExternal.addListener.bind(messageExternal),
      remove: messageExternal.removeListener.bind(messageExternal),
      has: messageExternal.hasListener.bind(messageExternal),
    };
    define(messageExternal, 'addListener', (listener: ExternalListener) => native.add(wrap(listener)));
    define(messageExternal, 'removeListener', (listener: ExternalListener) => native.remove(wrap(listener)));
    define(messageExternal, 'hasListener', (listener: ExternalListener) => native.has(wrap(listener)));
  }
  define(runtime as unknown as Record<string, unknown>, 'getContexts', (filter: unknown, callback: Callback) =>
    settle(api.contexts(filter), callback),
  );

  const runtimeApi = runtime as unknown as Record<string, unknown>;
  // Electron's own connectNative refuses every host as "disabled by the system administrator", so it is replaced.
  if (permissions.includes('nativeMessaging')) {
    type PortHandlers = { message(message: unknown): void; disconnect(error: string | null): void };
    const ports = new Map<number, PortHandlers>();
    api.subscribe('runtime.nativeMessage', (id, message) => ports.get(id as number)?.message(message));
    api.subscribe('runtime.nativeDisconnect', (id, error) =>
      ports.get(id as number)?.disconnect(error as string | null),
    );
    const listeners = () => {
      const set = new Set<Listener>();
      return {
        set,
        event: {
          addListener: (listener: Listener) => void set.add(listener),
          removeListener: (listener: Listener) => void set.delete(listener),
          hasListener: (listener: Listener) => set.has(listener),
          hasListeners: () => set.size > 0,
        },
      };
    };
    const fire = (set: Set<Listener>, ...args: unknown[]) => {
      for (const listener of [...set]) {
        try {
          listener(...args);
        } catch (error) {
          console.error(error);
        }
      }
    };
    const withLastError = (error: string | null, run: () => void) => {
      if (error === null) return run();
      const previous = Object.getOwnPropertyDescriptor(runtimeApi, 'lastError');
      try {
        Object.defineProperty(runtimeApi, 'lastError', { value: { message: error }, configurable: true });
      } catch {
        return run();
      }
      try {
        run();
      } finally {
        if (previous) Object.defineProperty(runtimeApi, 'lastError', previous);
        else delete runtimeApi.lastError;
      }
    };
    define(runtimeApi, 'connectNative', (application: unknown) => {
      const onMessage = listeners();
      const onDisconnect = listeners();
      let id: number | null = null;
      let open = true;
      const queue: unknown[] = [];
      const port = {
        name: '',
        onMessage: onMessage.event,
        onDisconnect: onDisconnect.event,
        postMessage: (message: unknown) => {
          if (!open) throw new Error('Attempting to use a disconnected port object');
          if (id === null) queue.push(message);
          else api.nativeMessaging('post', [id, message]).catch(() => {});
        },
        disconnect: () => {
          if (!open) return;
          open = false;
          if (id !== null) {
            ports.delete(id);
            api.nativeMessaging('disconnect', [id]).catch(() => {});
          }
        },
      };
      const end = (error: string | null) => {
        if (!open) return;
        open = false;
        if (id !== null) ports.delete(id);
        withLastError(error, () => fire(onDisconnect.set, port));
      };
      api.nativeMessaging('connect', [String(application)]).then(
        (value) => {
          id = value as number;
          if (!open) {
            api.nativeMessaging('disconnect', [id]).catch(() => {});
            return;
          }
          ports.set(id, { message: (message) => fire(onMessage.set, message, port), disconnect: end });
          for (const message of queue.splice(0)) api.nativeMessaging('post', [id, message]).catch(() => {});
        },
        (error: Error) => end(error.message),
      );
      return port;
    });
    define(runtimeApi, 'sendNativeMessage', (application: unknown, message: unknown, callback: Callback) =>
      settle(api.nativeMessaging('send', [String(application), message]), callback),
    );
  }

  type ContentScript = { id: string } & Record<string, unknown>;
  const scripting = chromeApi.scripting as Record<string, (...args: unknown[]) => Promise<unknown>> | undefined;
  // shortcut: needs the scripting permission too, since user scripts ride on Electron's registered content scripts.
  if (!chromeApi.userScripts && permissions.includes('userScripts') && scripting) {
    const PREFIX = 'yalqen-us-';
    const ours = (id: string) => id.startsWith(PREFIX);
    const original = (name: string) => scripting[name]!.bind(scripting);
    const nativeGet = original('getRegisteredContentScripts');
    const nativeUnregister = original('unregisterContentScripts');
    const native = {
      get: (filter?: unknown) => nativeGet(...(filter ? [filter] : [])) as Promise<ContentScript[]>,
      register: original('registerContentScripts'),
      update: original('updateContentScripts'),
      unregister: (ids: string[]) => nativeUnregister({ ids }),
      execute: original('executeScript'),
    };
    const call = (method: string, args: unknown[] = []) => api.userScripts(method, args);
    // Electron may not keep registered content scripts across restarts, so the worker restores them from Yalqen's copy.
    const sync = async () => {
      const wanted = (await call('registrations')) as ContentScript[];
      const have = new Set((await native.get()).map(({ id }) => id).filter(ours));
      const stale = [...have].filter((id) => !wanted.some((script) => script.id === id));
      if (stale.length) await native.unregister(stale);
      const missing = wanted.filter((script) => !have.has(script.id));
      if (missing.length) await native.register(missing);
    };
    const isWorker =
      typeof (globalThis as { ServiceWorkerGlobalScope?: unknown }).ServiceWorkerGlobalScope === 'function';
    const ready = isWorker ? sync().catch((error: unknown) => console.error(error)) : Promise.resolve();
    const apply = async (method: 'register' | 'update', scripts: unknown) => {
      await ready;
      const { token, registrations } = (await call(method, [scripts])) as {
        token: string;
        registrations: unknown[];
      };
      try {
        await (method === 'register' ? native.register(registrations) : native.update(registrations));
      } catch (error) {
        await call('revert', [token]);
        throw error;
      }
      await call('settle', [token]);
    };
    const run = (task: () => Promise<unknown>, callback: Callback) => settle(ready.then(task), callback);
    define(chromeApi, 'userScripts', {
      ExecutionWorld: { MAIN: 'MAIN', USER_SCRIPT: 'USER_SCRIPT' },
      register: (scripts: unknown, callback: Callback) => settle(apply('register', scripts), callback),
      update: (scripts: unknown, callback: Callback) => settle(apply('update', scripts), callback),
      getScripts: (filter: unknown, callback: Callback) =>
        run(
          () => call('getScripts', [typeof filter === 'function' ? undefined : filter]),
          lastArgument([filter, callback]),
        ),
      unregister: (filter: unknown, callback: Callback) =>
        run(
          async () => {
            const removed = (await call('unregister', [typeof filter === 'function' ? undefined : filter])) as string[];
            const have = new Set((await native.get()).map(({ id }) => id));
            const present = removed.filter((id) => have.has(id));
            if (present.length) await native.unregister(present);
          },
          lastArgument([filter, callback]),
        ),
      configureWorld: (properties: unknown, callback: Callback) =>
        run(() => call('configureWorld', [properties]), callback),
      getWorldConfigurations: (callback: Callback) => run(() => call('getWorldConfigurations'), callback),
      resetWorldConfiguration: (worldId: unknown, callback: Callback) =>
        run(
          () => call('resetWorldConfiguration', [typeof worldId === 'string' ? worldId : undefined]),
          lastArgument([worldId, callback]),
        ),
      execute: (injection: unknown, callback: Callback) =>
        run(async () => {
          const { target, world, injectImmediately } = (injection ?? {}) as Record<string, unknown>;
          const files = await call('executeFiles', [injection]);
          return native.execute({
            target,
            files,
            world: world === 'MAIN' ? 'MAIN' : 'ISOLATED',
            ...(typeof injectImmediately === 'boolean' ? { injectImmediately } : {}),
          });
        }, callback),
    });
    // The extension's own scripting calls must not see or drop the content scripts behind its user scripts.
    define(scripting, 'getRegisteredContentScripts', (filter: unknown, callback: Callback) =>
      settle(
        native
          .get(typeof filter === 'function' ? undefined : filter)
          .then((list) => list.filter(({ id }) => !ours(id))),
        lastArgument([filter, callback]),
      ),
    );
    define(scripting, 'unregisterContentScripts', (filter: unknown, callback: Callback) =>
      settle(
        (async () => {
          const wanted = (typeof filter === 'object' && filter !== null ? filter : {}) as { ids?: unknown };
          const ids = Array.isArray(wanted.ids)
            ? (wanted.ids as string[]).filter((id) => !ours(id))
            : (await native.get()).map(({ id }) => id).filter((id) => !ours(id));
          if (ids.length) await native.unregister(ids);
        })(),
        lastArgument([filter, callback]),
      ),
    );
  }

  if (!chromeApi.cookies && permissions.includes('cookies')) {
    const call = (method: string) => (details: unknown, callback: Callback) =>
      settle(api.cookies(method, details ?? {}), callback);
    define(chromeApi, 'cookies', {
      get: call('get'),
      getAll: call('getAll'),
      set: call('set'),
      remove: call('remove'),
      getAllCookieStores: (callback: Callback) => settle(api.cookies('getAllCookieStores', {}), callback),
      onChanged: event('cookies.onChanged'),
    });
  }

  if (!chromeApi.identity && permissions.includes('identity')) {
    const redirectUrl = (path = '') => `https://${runtime.id}.chromiumapp.org/${String(path).replace(/^\//, '')}`;
    const webAuthFlow = (details: unknown): Promise<string> => {
      const { url, interactive, abortOnLoadForNonInteractive, timeoutMsForNonInteractive } = (
        typeof details === 'object' && details !== null ? details : {}
      ) as Record<string, unknown>;
      if (typeof url !== 'string') return Promise.reject(new Error('Authorization url is required'));
      if (interactive !== true)
        return api.silentWebAuthFlow({ url, abortOnLoadForNonInteractive, timeoutMsForNonInteractive });
      return api.createTab({ url, active: true }).then(
        (tab) =>
          new Promise((resolve, reject) => {
            const { id } = tab as { id: number };
            const stop = () => {
              tabUpdated.removeListener(updated);
              tabRemoved.removeListener(removed);
            };
            const updated: Listener = (tabId, change) => {
              const next = (change as { url?: unknown } | undefined)?.url;
              if (tabId !== id || typeof next !== 'string' || !next.startsWith(redirectUrl())) return;
              stop();
              resolve(next);
              api.removeTabs(id).catch(() => {});
            };
            const removed: Listener = (tabId) => {
              if (tabId !== id) return;
              stop();
              reject(new Error('The user did not approve access.'));
            };
            tabUpdated.addListener(updated);
            tabRemoved.addListener(removed);
          }),
      );
    };
    define(chromeApi, 'identity', {
      getRedirectURL: redirectUrl,
      launchWebAuthFlow: (details: unknown, callback: Callback) => settle(webAuthFlow(details), callback),
      getAuthToken: (...args: unknown[]) =>
        settle(
          Promise.reject(new Error('getAuthToken needs a Chrome Google account; use launchWebAuthFlow')),
          lastArgument(args),
        ),
    });
  }

  if (!chromeApi.commands) {
    const commands = Object.entries(runtime.getManifest().commands ?? {}).map(
      ([name, { description = '', suggested_key }]) => ({ name, description, shortcut: api.shortcut(suggested_key) }),
    );
    define(chromeApi, 'commands', {
      getAll: (callback: Callback) => settle(Promise.resolve(commands), callback),
      onCommand: event('commands.onCommand'),
    });
  }

  define(tabs, 'group', tabCall('group'));
  define(tabs, 'ungroup', tabCall('ungroup'));
  if (permissions.includes('tabGroups')) {
    define(chromeApi, 'tabGroups', {
      TAB_GROUP_ID_NONE: -1,
      Color: Object.fromEntries(
        ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'].map((color) => [
          color.toUpperCase(),
          color,
        ]),
      ),
      get: tabCall('groupGet'),
      query: tabCall('groupQuery'),
      update: tabCall('groupUpdate'),
      move: tabCall('groupMove'),
      onCreated: event('tabGroups.onCreated'),
      onUpdated: event('tabGroups.onUpdated'),
      onRemoved: event('tabGroups.onRemoved'),
      onMoved: event(),
    });
  }

  const omniboxKeyword = (runtime.getManifest() as { omnibox?: { keyword?: unknown } }).omnibox?.keyword;
  if (!chromeApi.omnibox && typeof omniboxKeyword === 'string') {
    const changed = new Set<Listener>();
    api.subscribe('omnibox.onInputChanged', (text, requestId) => {
      const suggest = (results: unknown) => void api.omnibox('suggest', [requestId, results]).catch(() => {});
      for (const listener of [...changed]) {
        try {
          listener(text, suggest);
        } catch (error) {
          console.error(error);
        }
      }
    });
    define(chromeApi, 'omnibox', {
      setDefaultSuggestion: (suggestion: unknown, callback: Callback) =>
        settle(api.omnibox('setDefaultSuggestion', [suggestion]), callback),
      onInputStarted: event('omnibox.onInputStarted'),
      onInputChanged: {
        addListener: (listener: Listener) => void changed.add(listener),
        removeListener: (listener: Listener) => void changed.delete(listener),
        hasListener: (listener: Listener) => changed.has(listener),
        hasListeners: () => changed.size > 0,
      },
      onInputEntered: event('omnibox.onInputEntered'),
      onInputCancelled: event('omnibox.onInputCancelled'),
      onDeleteSuggestion: event(),
      OnInputEnteredDisposition: {
        CURRENT_TAB: 'currentTab',
        NEW_FOREGROUND_TAB: 'newForegroundTab',
        NEW_BACKGROUND_TAB: 'newBackgroundTab',
      },
      DescriptionStyleType: { URL: 'url', MATCH: 'match', DIM: 'dim' },
    });
  }

  // Electron's own chrome.debugger is missing or refuses every target, so it is replaced.
  if (permissions.includes('debugger')) {
    const call =
      (method: string) =>
      (...args: unknown[]) =>
        settle(
          api.debuggerCall(
            method,
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        );
    define(chromeApi, 'debugger', {
      attach: call('attach'),
      detach: call('detach'),
      sendCommand: call('sendCommand'),
      getTargets: call('getTargets'),
      onEvent: event('debugger.onEvent'),
      onDetach: event('debugger.onDetach'),
      DetachReason: { CANCELED_BY_USER: 'canceled_by_user', TARGET_CLOSED: 'target_closed' },
      TargetInfoType: { PAGE: 'page', BACKGROUND_PAGE: 'background_page', WORKER: 'worker', OTHER: 'other' },
    });
  }

  const browserCall =
    (namespace: string, method: string) =>
    (...args: unknown[]) =>
      settle(
        api.browserCall(
          namespace,
          method,
          args.filter((arg) => typeof arg !== 'function'),
        ),
        lastArgument(args),
      );
  const methods = (namespace: string, names: string[]) =>
    Object.fromEntries(names.map((name) => [name, browserCall(namespace, name)]));
  if (permissions.includes('sessions'))
    define(chromeApi, 'sessions', {
      MAX_SESSION_RESULTS: 25,
      ...methods('sessions', ['getRecentlyClosed', 'getDevices', 'restore']),
      onChanged: event('sessions.onChanged'),
    });
  if (!chromeApi.privacy && permissions.includes('privacy')) {
    const settingListeners = new Map<string, Set<Listener>>();
    api.subscribe('privacy.onChange', (service, details) => {
      for (const listener of [...(settingListeners.get(service as string) ?? [])]) {
        try {
          listener(details);
        } catch (error) {
          console.error(error);
        }
      }
    });
    const bridgedSetting = (service: string) => {
      const listeners = new Set<Listener>();
      settingListeners.set(service, listeners);
      return {
        get: (_details: unknown, callback: Callback) => settle(api.browserCall('privacy', 'get', [service]), callback),
        set: (details: unknown, callback: Callback) =>
          settle(api.browserCall('privacy', 'set', [service, details]), callback),
        clear: (_details: unknown, callback: Callback) =>
          settle(api.browserCall('privacy', 'clear', [service]), callback),
        onChange: {
          addListener: (listener: Listener) => void listeners.add(listener),
          removeListener: (listener: Listener) => void listeners.delete(listener),
          hasListener: (listener: Listener) => listeners.has(listener),
          hasListeners: () => listeners.size > 0,
        },
      };
    };
    const fixedSetting = (value: unknown) => ({
      get: (_details: unknown, callback: Callback) =>
        settle(Promise.resolve({ value, levelOfControl: 'not_controllable' }), callback),
      set: (_details: unknown, callback: Callback) =>
        settle(Promise.reject(new Error("Can't modify regular settings from an extension.")), callback),
      clear: (_details: unknown, callback: Callback) =>
        settle(Promise.reject(new Error("Can't modify regular settings from an extension.")), callback),
      onChange: event(),
    });
    define(chromeApi, 'privacy', {
      services: {
        passwordSavingEnabled: bridgedSetting('passwordSavingEnabled'),
        autofillAddressEnabled: bridgedSetting('autofillAddressEnabled'),
        autofillCreditCardEnabled: bridgedSetting('autofillCreditCardEnabled'),
        autofillEnabled: fixedSetting(true),
        alternateErrorPagesEnabled: fixedSetting(false),
        safeBrowsingEnabled: fixedSetting(true),
        safeBrowsingExtendedReportingEnabled: fixedSetting(false),
        searchSuggestEnabled: fixedSetting(true),
        spellingServiceEnabled: fixedSetting(false),
        translationServiceEnabled: fixedSetting(true),
      },
      network: {
        networkPredictionEnabled: fixedSetting(true),
        webRTCIPHandlingPolicy: {
          ...fixedSetting('default'),
          // The proxy setting changes it, so ask instead of reporting a fixed value.
          get: (_details: unknown, callback: Callback) =>
            settle(api.browserCall('privacy', 'get', ['webRTCIPHandlingPolicy']), callback),
        },
      },
      websites: {
        thirdPartyCookiesAllowed: fixedSetting(true),
        hyperlinkAuditingEnabled: fixedSetting(true),
        referrersEnabled: fixedSetting(true),
        doNotTrackEnabled: fixedSetting(false),
        protectedContentEnabled: fixedSetting(true),
        topicsEnabled: fixedSetting(false),
        fledgeEnabled: fixedSetting(false),
        adMeasurementEnabled: fixedSetting(false),
      },
      IPHandlingPolicy: {
        DEFAULT: 'default',
        DEFAULT_PUBLIC_AND_PRIVATE_INTERFACES: 'default_public_and_private_interfaces',
        DEFAULT_PUBLIC_INTERFACE_ONLY: 'default_public_interface_only',
        DISABLE_NON_PROXIED_UDP: 'disable_non_proxied_udp',
      },
    });
  }
  if (permissions.includes('topSites')) define(chromeApi, 'topSites', methods('topSites', ['get']));
  if (permissions.includes('search')) define(chromeApi, 'search', methods('search', ['query']));
  if (permissions.includes('readingList'))
    define(chromeApi, 'readingList', {
      ...methods('readingList', ['addEntry', 'removeEntry', 'updateEntry', 'query']),
      onEntryAdded: event('readingList.onEntryAdded'),
      onEntryRemoved: event('readingList.onEntryRemoved'),
      onEntryUpdated: event('readingList.onEntryUpdated'),
    });
  if (permissions.includes('browsingData'))
    define(
      chromeApi,
      'browsingData',
      methods('browsingData', [
        'settings',
        'remove',
        ...[
          'Appcache',
          'Cache',
          'CacheStorage',
          'Cookies',
          'Downloads',
          'FileSystems',
          'FormData',
          'History',
          'IndexedDB',
          'LocalStorage',
          'Passwords',
          'PluginData',
          'ServiceWorkers',
          'WebSQL',
        ].map((type) => `remove${type}`),
      ]),
    );
  if (permissions.includes('pageCapture'))
    define(chromeApi, 'pageCapture', {
      saveAsMHTML: (details: unknown, callback: Callback) =>
        settle(
          api
            .browserCall('pageCapture', 'saveAsMHTML', [details])
            .then((bytes) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'multipart/related' })),
          callback,
        ),
    });
  if (permissions.includes('tabCapture'))
    define(chromeApi, 'tabCapture', {
      getMediaStreamId: browserCall('tabCapture', 'getMediaStreamId'),
      getCapturedTabs: (callback: Callback) => settle(Promise.resolve([]), callback),
      onStatusChanged: event(),
    });
  if (permissions.includes('tts')) {
    const utterances = new Map<string, Listener>();
    api.subscribe('tts.onUtteranceEvent', (id, utteranceEvent) => {
      const listener = utterances.get(id as string);
      if (['end', 'interrupted', 'cancelled', 'error'].includes((utteranceEvent as { type: string }).type))
        utterances.delete(id as string);
      try {
        listener?.(utteranceEvent);
      } catch (error) {
        console.error(error);
      }
    });
    define(chromeApi, 'tts', {
      ...methods('tts', ['getVoices', 'isSpeaking', 'stop', 'pause', 'resume']),
      speak: (utterance: unknown, options: unknown, callback: Callback) => {
        if (typeof options === 'function') [options, callback] = [{}, options as Callback];
        const { onEvent, ...rest } = (typeof options === 'object' && options !== null ? options : {}) as {
          onEvent?: unknown;
        };
        const id = crypto.randomUUID();
        if (typeof onEvent === 'function') utterances.set(id, onEvent as Listener);
        return settle(api.browserCall('tts', 'speak', [id, utterance, rest]), callback);
      },
      onVoicesChanged: event(),
      EventType: Object.fromEntries(
        ['start', 'end', 'word', 'sentence', 'marker', 'interrupted', 'cancelled', 'error', 'pause', 'resume'].map(
          (type) => [type.toUpperCase(), type],
        ),
      ),
    });
  }

  if (!chromeApi.contextMenus && permissions.includes('contextMenus')) {
    let nextId = Date.now();
    const call = (method: string, args: unknown[], callback: Callback) =>
      settle(api.contextMenus(method, args), callback);
    const plain = (properties: unknown) => {
      const { onclick: _onclick, ...rest } = (
        typeof properties === 'object' && properties !== null ? properties : {}
      ) as Record<string, unknown>;
      return rest;
    };
    define(chromeApi, 'contextMenus', {
      ACTION_MENU_TOP_LEVEL_LIMIT: 6,
      create: (properties: unknown, callback: Callback) => {
        const options = plain(properties);
        const id = options.id ?? ++nextId;
        void call('create', [{ ...options, id }], callback ?? (() => {}));
        return id;
      },
      update: (id: unknown, properties: unknown, callback: Callback) =>
        call('update', [id, plain(properties)], callback),
      remove: (id: unknown, callback: Callback) => call('remove', [id], callback),
      removeAll: (callback: Callback) => call('removeAll', [], callback),
      onClicked: event('contextMenus.onClicked'),
    });
  }

  if (!chromeApi.notifications && permissions.includes('notifications')) {
    const call = (method: string, args: unknown[], callback: Callback) =>
      settle(api.notifications(method, args), callback);
    define(chromeApi, 'notifications', {
      create: (...args: unknown[]) => {
        const [id, options] = typeof args[0] === 'object' && args[0] !== null ? [undefined, args[0]] : args;
        return call('create', [id, options], lastArgument(args));
      },
      clear: (id: unknown, callback: Callback) => call('clear', [id], callback),
      getAll: (callback: Callback) => call('getAll', [], callback),
      getPermissionLevel: (callback: Callback) => call('getPermissionLevel', [], callback),
      onClicked: event('notifications.onClicked'),
      onButtonClicked: event('notifications.onButtonClicked'),
      onClosed: event('notifications.onClosed'),
      onShowSettings: event(),
      onPermissionLevelChanged: event(),
    });
  }

  if (!chromeApi.webNavigation && permissions.includes('webNavigation')) {
    define(chromeApi, 'webNavigation', {
      onBeforeNavigate: event('webNavigation.onBeforeNavigate'),
      onCommitted: event('webNavigation.onCommitted'),
      onDOMContentLoaded: event('webNavigation.onDOMContentLoaded'),
      onCompleted: event('webNavigation.onCompleted'),
      onErrorOccurred: event('webNavigation.onErrorOccurred'),
      onHistoryStateUpdated: event('webNavigation.onHistoryStateUpdated'),
      onReferenceFragmentUpdated: event('webNavigation.onReferenceFragmentUpdated'),
      onCreatedNavigationTarget: event(),
      onTabReplaced: event(),
      getAllFrames: (details: { tabId?: unknown } | undefined, callback: Callback) =>
        settle(api.frames(details?.tabId), callback),
      getFrame: (details: { tabId?: unknown; frameId?: unknown } | undefined, callback: Callback) =>
        settle(
          api
            .frames(details?.tabId)
            .then((frames) => frames?.find(({ frameId }) => frameId === details?.frameId) ?? null),
          callback,
        ),
    });
  }

  // Store extensions load unpacked, so Electron reports them as "development"; Chrome says "normal" for store installs.
  const management = chromeApi.management as Record<string, unknown> | undefined;
  if (management) {
    type Info = { id?: string; installType?: string; updateUrl?: string };
    const fromStore = (info: Info) =>
      info.installType === 'development' &&
      (info.updateUrl ?? (info.id === runtime.id ? runtime.getManifest().update_url : undefined))
        ? { ...info, installType: 'normal' }
        : info;
    for (const name of ['getSelf', 'get', 'getAll']) {
      const original = management[name] as ((...args: unknown[]) => Promise<Info | Info[]>) | undefined;
      if (typeof original !== 'function') continue;
      define(management, name, (...args: unknown[]) =>
        settle(
          original
            .apply(
              management,
              args.filter((arg) => typeof arg !== 'function'),
            )
            .then((result) => (Array.isArray(result) ? result.map(fromStore) : fromStore(result))),
          lastArgument(args),
        ),
      );
    }
  }

  const extensionNamespace = chromeApi.extension as Record<string, unknown> | undefined;
  for (const name of ['isAllowedFileSchemeAccess', 'isAllowedIncognitoAccess']) {
    if (extensionNamespace && typeof extensionNamespace[name] !== 'function')
      define(extensionNamespace, name, (callback: Callback) => settle(Promise.resolve(false), callback));
  }

  const library = (namespace: string, methods: string[], events: Record<string, ExtensionBridgeEvent | undefined>) => {
    if (chromeApi[namespace] || !permissions.includes(namespace)) return;
    const members: Record<string, unknown> = Object.fromEntries(
      methods.map((method) => [
        method,
        (...args: unknown[]) =>
          settle(
            api.library(
              namespace,
              method,
              args.filter((arg) => typeof arg !== 'function'),
            ),
            lastArgument(args),
          ),
      ]),
    );
    for (const [name, bridged] of Object.entries(events)) {
      const registered = event(bridged);
      members[name] =
        namespace === 'history'
          ? {
              ...registered,
              addListener: (listener: Listener) => {
                registered.addListener(listener);
                api.library('history', 'listen', []).catch(() => {});
              },
            }
          : registered;
    }
    define(chromeApi, namespace, members);
  };
  library('history', ['search', 'getVisits', 'addUrl', 'deleteUrl', 'deleteRange', 'deleteAll'], {
    onVisited: 'history.onVisited',
    onVisitRemoved: 'history.onVisitRemoved',
  });
  library(
    'bookmarks',
    [
      'get',
      'getChildren',
      'getRecent',
      'getTree',
      'getSubTree',
      'search',
      'create',
      'move',
      'update',
      'remove',
      'removeTree',
    ],
    {
      onCreated: 'bookmarks.onCreated',
      onRemoved: 'bookmarks.onRemoved',
      onChanged: 'bookmarks.onChanged',
      onMoved: 'bookmarks.onMoved',
      onChildrenReordered: undefined,
      onImportBegan: undefined,
      onImportEnded: undefined,
    },
  );
  library(
    'downloads',
    [
      'download',
      'search',
      'pause',
      'resume',
      'cancel',
      'show',
      'showDefaultFolder',
      'erase',
      'getFileIcon',
      'removeFile',
      'acceptDanger',
      'setShelfEnabled',
      'setUiOptions',
    ],
    {
      onCreated: 'downloads.onCreated',
      onChanged: 'downloads.onChanged',
      onErased: 'downloads.onErased',
    },
  );
  const sidePanelCall =
    (method: string) =>
    (...args: unknown[]) =>
      settle(
        api.sidePanel(
          method,
          args.filter((arg) => typeof arg !== 'function'),
        ),
        lastArgument(args),
      );
  if (!chromeApi.sidePanel && permissions.includes('sidePanel')) {
    define(chromeApi, 'sidePanel', {
      setOptions: sidePanelCall('setOptions'),
      getOptions: sidePanelCall('getOptions'),
      setPanelBehavior: sidePanelCall('setPanelBehavior'),
      getPanelBehavior: sidePanelCall('getPanelBehavior'),
      open: sidePanelCall('open'),
      close: sidePanelCall('close'),
      onOpened: event('sidePanel.onOpened'),
      onClosed: event('sidePanel.onClosed'),
    });
  }
  // Electron's own chrome.action is a stub that drops every value, so it is replaced, not only filled in.
  {
    type Pixels = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };
    const isPixels = (value: unknown): value is Pixels =>
      typeof value === 'object' && value !== null && 'data' in value && typeof (value as Pixels).width === 'number';
    // ImageData does not survive IPC, so it crosses as a PNG data url.
    const pngUrl = async (pixels: Pixels): Promise<string> => {
      const canvas = new OffscreenCanvas(pixels.width, pixels.height);
      canvas.getContext('2d')!.putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return `data:image/png;base64,${btoa(binary)}`;
    };
    const imageData = async (value: unknown): Promise<unknown> => {
      if (isPixels(value)) return pngUrl(value);
      if (typeof value !== 'object' || value === null) return value;
      const entries = await Promise.all(
        Object.entries(value).map(async ([size, pixels]) => [size, isPixels(pixels) ? await pngUrl(pixels) : pixels]),
      );
      return Object.fromEntries(entries);
    };
    const call =
      (method: string) =>
      (...args: unknown[]) =>
        settle(
          api.action(
            method,
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        );
    const clicked = event('action.onClicked');
    const actionApi = {
      ...Object.fromEntries(
        [
          'setBadgeText',
          'getBadgeText',
          'setBadgeBackgroundColor',
          'getBadgeBackgroundColor',
          'setBadgeTextColor',
          'getBadgeTextColor',
          'setTitle',
          'getTitle',
          'setPopup',
          'getPopup',
          'enable',
          'disable',
          'isEnabled',
          'openPopup',
        ].map((method) => [method, call(method)]),
      ),
      setIcon: (details: unknown, callback: Callback) => {
        const { imageData: raw, ...rest } = (typeof details === 'object' && details !== null ? details : {}) as {
          imageData?: unknown;
        };
        return settle(
          imageData(raw).then((converted) =>
            api.action('setIcon', [converted === undefined ? rest : { ...rest, imageData: converted }]),
          ),
          callback,
        );
      },
      getUserSettings: (callback: Callback) => settle(Promise.resolve({ isOnToolbar: true }), callback),
      onClicked: {
        ...clicked,
        addListener: (listener: Listener) => {
          clicked.addListener(listener);
          api.action('listen', []).catch(() => {});
        },
      },
    };
    define(chromeApi, 'action', actionApi);
    define(chromeApi, 'browserAction', actionApi);
  }

  const downloads = chromeApi.downloads as Record<string, unknown> | undefined;
  if (downloads && !downloads.onDeterminingFilename) {
    type Naming = (item: unknown, suggest: (suggestion?: unknown) => void) => unknown;
    const naming = new Set<Naming>();
    // A context without listeners stays silent, so it cannot end a request that the worker still answers.
    api.subscribe('downloads.onDeterminingFilename', (item, requestId) => {
      if (naming.size === 0) return;
      let answered = false;
      let later = false;
      const suggest = (suggestion?: unknown) => {
        if (answered) return;
        answered = true;
        api.library('downloads', 'suggest', [requestId, suggestion ?? null]).catch(() => {});
      };
      for (const listener of [...naming]) {
        try {
          if (listener(item, suggest) === true) later = true;
        } catch (error) {
          console.error(error);
        }
      }
      if (!later) suggest();
    });
    define(downloads, 'onDeterminingFilename', {
      addListener: (listener: Naming) => {
        naming.add(listener);
        api.library('downloads', 'listen', []).catch(() => {});
      },
      removeListener: (listener: Naming) => void naming.delete(listener),
      hasListener: (listener: Naming) => naming.has(listener),
      hasListeners: () => naming.size > 0,
    });
  }
  if (downloads && permissions.includes('downloads.open') && !downloads.open) {
    // Chrome opens a downloaded file only in response to a user gesture.
    define(downloads, 'open', (id: unknown, callback: Callback) =>
      settle(
        (globalThis as { navigator?: { userActivation?: { isActive: boolean } } }).navigator?.userActivation?.isActive
          ? api.library('downloads', 'open', [id])
          : Promise.reject(new Error('downloads.open requires a user gesture')),
        callback,
      ),
    );
  }

  if (!chromeApi.windows) {
    const WINDOW_ID_NONE = -1;
    const WINDOW_ID_CURRENT = -2;
    type Window = ExtensionWindows['windows'][number];
    const pick = (choose: (result: ExtensionWindows) => Window | undefined) =>
      api.windows().then((result) => {
        const window = choose(result);
        if (!window) throw new Error('No browser window');
        return window;
      });
    const lastFocused = ({ windows }: ExtensionWindows) => windows.find((window) => window.focused) ?? windows[0];
    const current = (result: ExtensionWindows) =>
      result.windows.find((window) => window.id === result.currentId) ?? lastFocused(result);
    define(chromeApi, 'windows', {
      WINDOW_ID_NONE,
      WINDOW_ID_CURRENT,
      getCurrent: (...args: unknown[]) => settle(pick(current), lastArgument(args)),
      getLastFocused: (...args: unknown[]) => settle(pick(lastFocused), lastArgument(args)),
      get: (id: unknown, ...args: unknown[]) =>
        settle(
          pick(id === WINDOW_ID_CURRENT ? current : ({ windows }) => windows.find((window) => window.id === id)),
          lastArgument(args),
        ),
      getAll: (...args: unknown[]) =>
        settle(
          api.windows().then(({ windows }) => windows),
          lastArgument(args),
        ),
      create: (...args: unknown[]) =>
        settle(
          api.windowCall(
            'create',
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        ),
      update: (...args: unknown[]) =>
        settle(
          api.windowCall(
            'update',
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        ),
      remove: (...args: unknown[]) =>
        settle(
          api.windowCall(
            'remove',
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        ),
      onCreated: event('windows.onCreated'),
      onRemoved: event('windows.onRemoved'),
      onFocusChanged: event('windows.onFocusChanged'),
    });
  }

  const netRequestPermissions = ['declarativeNetRequest', 'declarativeNetRequestWithHostAccess'];
  if (netRequestPermissions.some((name) => permissions.includes(name))) {
    const netRequestCall =
      (method: string) =>
      (...args: unknown[]) =>
        settle(
          api.netRequest(
            method,
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        );
    define(chromeApi, 'declarativeNetRequest', {
      ...Object.fromEntries(
        [
          'getAvailableStaticRuleCount',
          'getDisabledRuleIds',
          'getDynamicRules',
          'getEnabledRulesets',
          'getMatchedRules',
          'getSessionRules',
          'isRegexSupported',
          'setExtensionActionOptions',
          'updateDynamicRules',
          'updateEnabledRulesets',
          'updateSessionRules',
          'updateStaticRules',
        ].map((method) => [method, netRequestCall(method)]),
      ),
      DYNAMIC_RULESET_ID: '_dynamic',
      SESSION_RULESET_ID: '_session',
      GUARANTEED_MINIMUM_STATIC_RULES: 30000,
      MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
      MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000,
      MAX_NUMBER_OF_SESSION_RULES: 5000,
      MAX_NUMBER_OF_UNSAFE_SESSION_RULES: 5000,
      MAX_NUMBER_OF_REGEX_RULES: 1000,
      MAX_NUMBER_OF_STATIC_RULESETS: 100,
      MAX_NUMBER_OF_ENABLED_STATIC_RULESETS: 50,
      MAX_GETMATCHEDRULES_CALLS_PER_INTERVAL: 20,
      GETMATCHEDRULES_QUOTA_INTERVAL: 10,
      RuleActionType: {
        BLOCK: 'block',
        REDIRECT: 'redirect',
        ALLOW: 'allow',
        UPGRADE_SCHEME: 'upgradeScheme',
        MODIFY_HEADERS: 'modifyHeaders',
        ALLOW_ALL_REQUESTS: 'allowAllRequests',
      },
      HeaderOperation: { APPEND: 'append', SET: 'set', REMOVE: 'remove' },
      ResourceType: Object.fromEntries(
        [
          'main_frame',
          'sub_frame',
          'stylesheet',
          'script',
          'image',
          'font',
          'object',
          'xmlhttprequest',
          'ping',
          'csp_report',
          'media',
          'websocket',
          'webtransport',
          'webbundle',
          'other',
        ].map((type) => [type.toUpperCase(), type]),
      ),
      onRuleMatchedDebug: event(),
    });
    if (runtime.dynamicId) api.netRequest('useDynamicId', [runtime.dynamicId]).catch(() => undefined);
  }

  const bridged = [
    'cookies',
    'identity',
    'history',
    'bookmarks',
    'downloads',
    'downloads.open',
    'sidePanel',
    ...netRequestPermissions,
    'declarativeNetRequestFeedback',
    'privacy',
  ].filter((name) => permissions.includes(name));
  const native = chromeApi.permissions as
    | {
        contains(query: unknown): Promise<boolean>;
        getAll(): Promise<{ permissions?: string[]; origins?: string[] }>;
        request(query: unknown): Promise<boolean>;
      }
    | undefined;
  if (native && bridged.length > 0) {
    const split = (query: unknown) => {
      const { permissions: names, ...rest } = (typeof query === 'object' && query !== null ? query : {}) as {
        permissions?: unknown;
      };
      const list = Array.isArray(names) ? names : [];
      return {
        granted: list.every((name) => !bridged.includes(name) || permissions.includes(name)),
        rest: { ...rest, permissions: list.filter((name) => !bridged.includes(name)) },
      };
    };
    const original = {
      contains: native.contains?.bind(native),
      request: native.request?.bind(native),
    };
    const check = (method: 'contains' | 'request') => (query: unknown, callback: Callback) => {
      const { granted, rest } = split(query);
      const nothingElse = rest.permissions.length === 0 && !(rest as { origins?: unknown[] }).origins?.length;
      const forward = original[method];
      const result = !granted
        ? Promise.resolve(false)
        : nothingElse || !forward
          ? Promise.resolve(true)
          : forward(rest);
      return settle(result, callback);
    };
    const getAll = native.getAll.bind(native);
    define(native, 'contains', check('contains'));
    define(native, 'request', check('request'));
    define(native, 'getAll', (callback: Callback) =>
      settle(
        getAll().then((all) => ({ ...all, permissions: [...new Set([...(all.permissions ?? []), ...bridged])] })),
        callback,
      ),
    );
  }
}

contextBridge.executeInMainWorld({ func: installExtensionApis, args: [bridge] });
ipcRenderer.send(ExtensionBridgeChannel.subscribe);
