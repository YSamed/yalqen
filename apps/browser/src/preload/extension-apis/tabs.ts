import type { ApiContext } from './context.js';

export function installTabs({ api, tabs, runtime, relay, event, define }: ApiContext) {
  const calls = {
    create: relay(([properties]) => api.createTab(properties ?? {})),
    remove: relay(([ids]) => api.removeTabs(ids)),
    query: relay(([query]) => api.queryTabs(query)),
    getCurrent: relay(() => api.currentTab()),
  };
  for (const [method, call] of Object.entries(calls)) define(tabs, method, call);
  const tabUpdated = event('tabs.onUpdated');
  const tabRemoved = event('tabs.onRemoved');
  define(tabs, 'onUpdated', tabUpdated);
  define(tabs, 'onRemoved', tabRemoved);
  define(tabs, 'onCreated', event('tabs.onCreated'));
  define(tabs, 'onActivated', event('tabs.onActivated'));
  // Electron's own tabs.get and tabs.update know nothing of Yalqen's tab strip (index, pinned, activation).
  const tabCall = (method: string) => relay((args) => api.tabCall(method, args));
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
  define(runtime, 'openOptionsPage', tabCall('openOptionsPage'));
  define(runtime, 'onInstalled', event('runtime.onInstalled'));
  return { tabUpdated, tabRemoved, tabCall };
}
