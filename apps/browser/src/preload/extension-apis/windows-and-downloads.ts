import type { ApiContext, Callback } from './context.js';
import type { ExtensionWindows } from '../../shared/extension-bridge.js';

export function installWindowsAndDownloads({
  api,
  chromeApi,
  permissions,
  settle,
  lastArgument,
  event,
  define,
}: ApiContext): void {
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
    define(downloads, 'open', (id: unknown, callback: Callback) =>
      settle(
        (globalThis as { navigator?: { userActivation?: { isActive: boolean } } }).navigator?.userActivation?.isActive
          ? api.library('downloads', 'open', [id])
          : Promise.reject(new Error('downloads.open requires a user gesture')),
        callback,
      ),
    );
  }

  if (!chromeApi.windows) {
    const WINDOW_ID_NONE = -1;
    const WINDOW_ID_CURRENT = -2;
    type Window = ExtensionWindows['windows'][number];
    const pick = (choose: (result: ExtensionWindows) => Window | undefined) =>
      api.windows().then((result) => {
        const window = choose(result);
        if (!window) throw new Error('No browser window');
        return window;
      });
    const lastFocused = ({ windows }: ExtensionWindows) => windows.find((window) => window.focused) ?? windows[0];
    const current = (result: ExtensionWindows) =>
      result.windows.find((window) => window.id === result.currentId) ?? lastFocused(result);
    define(chromeApi, 'windows', {
      WINDOW_ID_NONE,
      WINDOW_ID_CURRENT,
      getCurrent: (...args: unknown[]) => settle(pick(current), lastArgument(args)),
      getLastFocused: (...args: unknown[]) => settle(pick(lastFocused), lastArgument(args)),
      get: (id: unknown, ...args: unknown[]) =>
        settle(
          pick(id === WINDOW_ID_CURRENT ? current : ({ windows }) => windows.find((window) => window.id === id)),
          lastArgument(args),
        ),
      getAll: (...args: unknown[]) =>
        settle(
          api.windows().then(({ windows }) => windows),
          lastArgument(args),
        ),
      create: (...args: unknown[]) =>
        settle(
          api.windowCall(
            'create',
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        ),
      update: (...args: unknown[]) =>
        settle(
          api.windowCall(
            'update',
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        ),
      remove: (...args: unknown[]) =>
        settle(
          api.windowCall(
            'remove',
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        ),
      onCreated: event('windows.onCreated'),
      onRemoved: event('windows.onRemoved'),
      onFocusChanged: event('windows.onFocusChanged'),
    });
  }
}
