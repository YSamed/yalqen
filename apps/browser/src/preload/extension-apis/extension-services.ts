import type { ApiContext, Listener } from './context.js';
import type { installTabs } from './tabs.js';
import { objectOf } from '../../shared/untyped.js';

export function installExtensionServices(
  { api, chromeApi, tabs, runtime, manifest, permissions, relay, emitter, event, define }: ApiContext,
  { tabUpdated, tabRemoved, tabCall }: ReturnType<typeof installTabs>,
): void {
  if (!chromeApi.cookies && permissions.includes('cookies')) {
    const call = (method: string) => relay(([details]) => api.cookies(method, details ?? {}));
    define(chromeApi, 'cookies', {
      get: call('get'),
      getAll: call('getAll'),
      set: call('set'),
      remove: call('remove'),
      getAllCookieStores: call('getAllCookieStores'),
      onChanged: event('cookies.onChanged'),
    });
  }

  if (!chromeApi.identity && permissions.includes('identity')) {
    const redirectUrl = (path = '') => `https://${runtime.id}.chromiumapp.org/${String(path).replace(/^\//, '')}`;
    const webAuthFlow = (details: unknown): Promise<string> => {
      const { url, interactive, abortOnLoadForNonInteractive, timeoutMsForNonInteractive } = objectOf(details);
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
      launchWebAuthFlow: relay(([details]) => webAuthFlow(details)),
      getAuthToken: relay(async () => {
        throw new Error('getAuthToken needs a Chrome Google account; use launchWebAuthFlow');
      }),
    });
  }

  if (!chromeApi.commands) {
    const commands = Object.entries(manifest.commands ?? {}).map(([name, { description = '', suggested_key }]) => ({
      name,
      description,
      shortcut: api.shortcut(suggested_key),
    }));
    define(chromeApi, 'commands', {
      getAll: relay(async () => commands),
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

  if (!chromeApi.omnibox && typeof manifest.omnibox?.keyword === 'string') {
    const changed = emitter();
    api.subscribe('omnibox.onInputChanged', (text, requestId) =>
      changed.fire(text, (results: unknown) => void api.omnibox('suggest', [requestId, results]).catch(() => {})),
    );
    define(chromeApi, 'omnibox', {
      setDefaultSuggestion: relay((args) => api.omnibox('setDefaultSuggestion', args)),
      onInputStarted: event('omnibox.onInputStarted'),
      onInputChanged: changed.event,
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
    const call = (method: string) => relay((args) => api.debuggerCall(method, args));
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
