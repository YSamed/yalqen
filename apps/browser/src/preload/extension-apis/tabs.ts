import type { ApiContext, Callback } from './context.js';

export function installTabs({ api, tabs, runtime, settle, lastArgument, event, define }: ApiContext) {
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
  return { tabUpdated, tabRemoved, tabCall };
}
