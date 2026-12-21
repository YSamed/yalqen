import type { ApiContext, Callback, Listener } from './context.js';

export function installMessaging({ api, runtime, permissions, settle, define }: ApiContext): void {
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
}
