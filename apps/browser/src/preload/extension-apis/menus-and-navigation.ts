import type { ApiContext } from './context.js';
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
    const plain = (properties: unknown) => {
      const { onclick: _onclick, ...rest } = objectOf(properties);
      return rest;
    };
    define(chromeApi, 'contextMenus', {
      ACTION_MENU_TOP_LEVEL_LIMIT: 6,
      create: (properties: unknown, callback: unknown) => {
        const options = plain(properties);
        // Yalqen saves the menu of a worker, which would add an item without an id again at every start. Chrome refuses it.
        const id = options.id ?? (manifest.background?.service_worker ? undefined : ++nextId);
        void create({ ...options, id }, typeof callback === 'function' ? callback : () => {});
        return id;
      },
      update: relay(([id, properties]) => api.contextMenus('update', [id, plain(properties)])),
      remove: call('remove'),
      removeAll: call('removeAll'),
      onClicked: event('contextMenus.onClicked'),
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
        // A proxy an extension sets is used in private windows too, and a VPN warns its user when it thinks it is not.
        relay(async () => name === 'isAllowedIncognitoAccess' && permissions.includes('proxy')),
      );
  }
}
