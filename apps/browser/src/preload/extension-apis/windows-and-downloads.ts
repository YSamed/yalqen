import type { ApiContext } from './context.js';
import type { ExtensionWindows } from '../../shared/extension-bridge.js';

export function installWindowsAndDownloads({ api, chromeApi, permissions, relay, event, define }: ApiContext): void {
  const downloads = chromeApi.downloads as Record<string, unknown> | undefined;
  if (downloads && !downloads.onDeterminingFilename) {
    type Naming = (item: unknown, suggest: (suggestion?: unknown) => void) => unknown;
    const naming = new Set<Naming>();
    // A context without listeners stays silent, so it cannot end a request that the worker still answers.
    api.subscribe('downloads.onDeterminingFilename', (item, requestId) => {
      if (naming.size === 0) return;
      let answered = false;
      let later = false;
      const suggest = (suggestion?: unknown) => {
        if (answered) return;
        answered = true;
        api.library('downloads', 'suggest', [requestId, suggestion ?? null]).catch(() => {});
      };
      for (const listener of [...naming]) {
        try {
          if (listener(item, suggest) === true) later = true;
        } catch (error) {
          console.error(error);
        }
      }
      if (!later) suggest();
    });
    define(downloads, 'onDeterminingFilename', {
      addListener: (listener: Naming) => {
        naming.add(listener);
        api.library('downloads', 'listen', []).catch(() => {});
      },
      removeListener: (listener: Naming) => void naming.delete(listener),
      hasListener: (listener: Naming) => naming.has(listener),
      hasListeners: () => naming.size > 0,
    });
  }
  if (downloads && permissions.includes('downloads.open') && !downloads.open) {
    // Chrome opens a downloaded file only in response to a user gesture.
    define(
      downloads,
      'open',
      relay(async (args) => {
        const { navigator } = globalThis as { navigator?: { userActivation?: { isActive: boolean } } };
        if (!navigator?.userActivation?.isActive) throw new Error('downloads.open requires a user gesture');
        return api.library('downloads', 'open', args);
      }),
    );
  }

  if (!chromeApi.windows) {
    const WINDOW_ID_CURRENT = -2;
    type Window = ExtensionWindows['windows'][number];
    const pick = async (choose: (result: ExtensionWindows) => Window | undefined) => {
      const window = choose(await api.windows());
      if (!window) throw new Error('No browser window');
      return window;
    };
    const lastFocused = ({ windows }: ExtensionWindows) => windows.find((window) => window.focused) ?? windows[0];
    const current = (result: ExtensionWindows) =>
      result.windows.find((window) => window.id === result.currentId) ?? lastFocused(result);
    const call = (method: string) => relay((args) => api.windowCall(method, args));
    define(chromeApi, 'windows', {
      WINDOW_ID_NONE: -1,
      WINDOW_ID_CURRENT,
      getCurrent: relay(() => pick(current)),
      getLastFocused: relay(() => pick(lastFocused)),
      get: relay(([id]) =>
        pick(id === WINDOW_ID_CURRENT ? current : ({ windows }) => windows.find((window) => window.id === id)),
      ),
      getAll: relay(async () => (await api.windows()).windows),
      create: call('create'),
      update: call('update'),
      remove: call('remove'),
      onCreated: event('windows.onCreated'),
      onRemoved: event('windows.onRemoved'),
      onFocusChanged: event('windows.onFocusChanged'),
    });
  }
}
