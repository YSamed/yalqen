import type { ApiContext, Listener } from './context.js';
import { objectOf } from '../../shared/untyped.js';

export function installMenusAndNavigation({
  api,
  chromeApi,
  runtime,
  manifest,
  permissions,
  relay,
  event,
  define,
}: ApiContext): void {
  if (!chromeApi.contextMenus && permissions.includes('contextMenus')) {
    let nextId = Date.now();
    const call = (method: string) => relay((args) => api.contextMenus(method, args));
    const create = call('create');
    // Background pages may give an item its own click handler, which cannot cross the bridge.
    const clicks = new Map<unknown, Listener>();
    const plain = (id: unknown, properties: unknown) => {
      const { onclick, ...rest } = objectOf(properties);
      if (typeof onclick === 'function') clicks.set(id, onclick as Listener);
      return rest;
    };
    const onClicked = event('contextMenus.onClicked');
    onClicked.addListener((info, tab) => clicks.get(objectOf(info).menuItemId)?.(info, tab));
    define(chromeApi, 'contextMenus', {
      ACTION_MENU_TOP_LEVEL_LIMIT: 6,
      create: (properties: unknown, callback: unknown) => {
        const id = objectOf(properties).id ?? ++nextId;
        const options = plain(id, properties);
        void create({ ...options, id }, typeof callback === 'function' ? callback : () => {});
        return id;
      },
      update: relay(([id, properties]) => api.contextMenus('update', [id, plain(id, properties)])),
      remove: relay(([id]) => {
        clicks.delete(id);
        return api.contextMenus('remove', [id]);
      }),
      removeAll: relay(() => {
        clicks.clear();
        return api.contextMenus('removeAll', []);
      }),
      onClicked,
    });
  }

  if (!chromeApi.notifications && permissions.includes('notifications')) {
    const call = (method: string) => relay((args) => api.notifications(method, args));
    define(chromeApi, 'notifications', {
      create: relay((args) =>
        api.notifications('create', typeof args[0] === 'object' && args[0] !== null ? [undefined, args[0]] : args),
      ),
      clear: call('clear'),
      getAll: call('getAll'),
      getPermissionLevel: call('getPermissionLevel'),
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
      getAllFrames: relay(([details]) => api.frames(objectOf(details).tabId)),
      getFrame: relay(async ([details]) => {
        const { tabId, frameId } = objectOf(details);
        return (await api.frames(tabId))?.find((frame) => frame.frameId === frameId) ?? null;
      }),
    });
  }

  // Store extensions load unpacked, so Electron reports them as "development"; Chrome says "normal" for store installs.
  const management = chromeApi.management as Record<string, unknown> | undefined;
  if (management) {
    type Info = { id?: string; installType?: string; updateUrl?: string };
    const fromStore = (info: Info) =>
      info.installType === 'development' &&
      (info.updateUrl ?? (info.id === runtime.id ? manifest.update_url : undefined))
        ? { ...info, installType: 'normal' }
        : info;
    for (const name of ['getSelf', 'get', 'getAll']) {
      const original = management[name] as ((...args: unknown[]) => Promise<Info | Info[]>) | undefined;
      if (typeof original !== 'function') continue;
      define(
        management,
        name,
        relay(async (args) => {
          const result = await original.apply(management, args);
          return Array.isArray(result) ? result.map(fromStore) : fromStore(result);
        }),
      );
    }
  }

  const extensionNamespace = chromeApi.extension as Record<string, unknown> | undefined;
  for (const name of ['isAllowedFileSchemeAccess', 'isAllowedIncognitoAccess']) {
    if (extensionNamespace && typeof extensionNamespace[name] !== 'function')
      define(
        extensionNamespace,
        name,
        relay(async () => false),
      );
  }
}
