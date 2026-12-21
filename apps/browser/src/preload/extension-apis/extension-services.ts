import type { ApiContext, Callback, Listener } from './context.js';
import type { installTabs } from './tabs.js';

export function installExtensionServices(
  { api, chromeApi, tabs, runtime, permissions, settle, lastArgument, event, define }: ApiContext,
  { tabUpdated, tabRemoved, tabCall }: ReturnType<typeof installTabs>,
): void {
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
}
