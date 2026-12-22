import type { ApiContext } from './context.js';

export function installMessaging({ api, runtime, permissions, relay, emitter, define }: ApiContext): void {
  type ExternalListener = (message: unknown, sender: { tab?: { url?: string } }, sendResponse: unknown) => unknown;
  type NativeEvent = Record<'addListener' | 'removeListener' | 'hasListener', (listener: ExternalListener) => unknown>;
  const messageExternal = runtime.onMessageExternal as NativeEvent | undefined;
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
  define(
    runtime,
    'getContexts',
    relay(([filter]) => api.contexts(filter)),
  );

  // Electron's own connectNative refuses every host as "disabled by the system administrator", so it is replaced.
  if (permissions.includes('nativeMessaging')) {
    type PortHandlers = { message(message: unknown): void; disconnect(error: string | null): void };
    const ports = new Map<number, PortHandlers>();
    api.subscribe('runtime.nativeMessage', (id, message) => ports.get(id as number)?.message(message));
    api.subscribe('runtime.nativeDisconnect', (id, error) =>
      ports.get(id as number)?.disconnect(error as string | null),
    );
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
    define(runtime, 'connectNative', (application: unknown) => {
      const onMessage = emitter();
      const onDisconnect = emitter();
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
        withLastError(error, () => onDisconnect.fire(port));
      };
      api.nativeMessaging('connect', [String(application)]).then(
        (value) => {
          id = value as number;
          if (!open) {
            api.nativeMessaging('disconnect', [id]).catch(() => {});
            return;
          }
          ports.set(id, { message: (message) => onMessage.fire(message, port), disconnect: end });
          for (const message of queue.splice(0)) api.nativeMessaging('post', [id, message]).catch(() => {});
        },
        (error: Error) => end(error.message),
      );
      return port;
    });
    define(
      runtime,
      'sendNativeMessage',
      relay(([application, message]) => api.nativeMessaging('send', [String(application), message])),
    );
  }
}
