import type { ApiContext, Listener } from './context.js';

export function installProxy({ api, chromeApi, permissions, relay, event, define }: ApiContext): void {
  if (!permissions.includes('proxy')) return;
  const setting = (method: string) => relay(([details]) => api.browserCall('proxy', method, [details]));
  // Electron has a chrome.proxy whose calls all fail, and it puts that object back when chrome.proxy is replaced.
  const proxy = chromeApi.proxy as Record<string, unknown> | undefined;
  if (!proxy) return;
  define(proxy, 'settings', {
    get: setting('get'),
    set: setting('set'),
    clear: setting('clear'),
    onChange: event('proxy.onChange'),
  });
  // shortcut: only failed pages and frames are reported; add other requests when an extension needs them to recover.
  define(proxy, 'onProxyError', event('proxy.onProxyError'));

  const webRequest = chromeApi.webRequest as Record<string, unknown> | undefined;
  if (!webRequest) return;
  // The browser's own request listeners switch the native event off, and VPNs renew their password when it fires.
  // shortcut: one event every few seconds, without the address; send each request when an extension needs to see them.
  define(webRequest, 'onBeforeRequest', event('webRequest.onBeforeRequest'));
  // Electron never tells extensions about a proxy that asks for a password, so the bridge passes the question on.
  const listeners = new Map<Listener, boolean>();
  api.subscribe('webRequest.onAuthRequired', (details) => {
    const { requestId } = details as { requestId: string };
    const answer = (response: unknown) =>
      void api.browserCall('proxy', 'answerAuth', [requestId, response]).catch(console.error);
    for (const [listener, waits] of listeners) {
      try {
        const response = (listener as (...args: unknown[]) => unknown)(details, waits ? answer : undefined);
        if (!waits && response) answer(response);
      } catch (error) {
        console.error(error);
      }
    }
  });
  define(webRequest, 'onAuthRequired', {
    addListener: (listener: Listener, _filter: unknown, extra?: string[]) =>
      void listeners.set(listener, extra?.includes('asyncBlocking') ?? false),
    removeListener: (listener: Listener) => void listeners.delete(listener),
    hasListener: (listener: Listener) => listeners.has(listener),
    hasListeners: () => listeners.size > 0,
  });
}
