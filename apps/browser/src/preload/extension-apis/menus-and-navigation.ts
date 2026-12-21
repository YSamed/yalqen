import type { ApiContext, Callback } from './context.js';

export function installMenusAndNavigation({
  api,
  chromeApi,
  runtime,
  permissions,
  settle,
  lastArgument,
  event,
  define,
}: ApiContext): void {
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
}
