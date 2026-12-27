import type { ApiContext } from './context.js';
import { listOf, objectOf } from '../../shared/untyped.js';

type Details = Record<string, unknown>;

// What Chrome offers only to Manifest V2 extensions, and Electron lacks or breaks.
export function installManifestV2(context: ApiContext): void {
  if (context.manifest.manifest_version !== 2) return;
  installWebRequest(context);
  installLegacyTabs(context);
  installPageAction(context);
  installViews(context);
  installFrames(context);
}

function installWebRequest({ api, chromeApi, permissions, relay, event, define }: ApiContext): void {
  if (!permissions.includes('webRequest')) return;
  type RequestListener = (details: Details) => unknown;
  const listeners = new Map<number, { listener: RequestListener; blocking: boolean }>();
  let nextId = 0;
  const requestEvent = (name: string) => {
    const ids = new Map<RequestListener, number>();
    return {
      addListener: (listener: RequestListener, filter: unknown, extra?: unknown) => {
        if (ids.has(listener)) return;
        const id = ++nextId;
        ids.set(listener, id);
        listeners.set(id, { listener, blocking: listOf(extra).includes('blocking') });
        api.webRequest('listen', [id, name, filter, extra ?? []]).catch((error: unknown) => console.error(error));
      },
      removeListener: (listener: RequestListener) => {
        const id = ids.get(listener);
        if (id === undefined) return;
        ids.delete(listener);
        listeners.delete(id);
        api.webRequest('unlisten', [id]).catch(() => {});
      },
      hasListener: (listener: RequestListener) => ids.has(listener),
      hasListeners: () => ids.size > 0,
    };
  };
  api.subscribe('webRequest.event', (token, ids, raw) => {
    const details = { ...objectOf(raw) };
    const answer: Details = {};
    for (const id of listOf(ids)) {
      const registered = listeners.get(id as number);
      if (!registered) continue;
      try {
        const response = objectOf(registered.listener(details));
        if (!registered.blocking) continue;
        if (response.cancel === true) answer.cancel = true;
        if (typeof response.redirectUrl === 'string') answer.redirectUrl ??= response.redirectUrl;
        for (const headers of ['requestHeaders', 'responseHeaders'])
          if (Array.isArray(response[headers])) details[headers] = answer[headers] = response[headers];
      } catch (error) {
        console.error(error);
      }
    }
    if (token !== null) api.webRequest('answer', [token, answer]).catch(() => {});
  });
  define(chromeApi, 'webRequest', {
    ...objectOf(chromeApi.webRequest),
    ...Object.fromEntries(
      [
        'onBeforeRequest',
        'onBeforeSendHeaders',
        'onSendHeaders',
        'onHeadersReceived',
        'onBeforeRedirect',
        'onResponseStarted',
        'onCompleted',
        'onErrorOccurred',
      ].map((name) => [name, requestEvent(name)]),
    ),
    // shortcut: never fires, since Yalqen answers sign-in requests itself; bridge app's "login" event if a proxy extension needs it.
    onAuthRequired: event(),
    onActionIgnored: event(),
    handlerBehaviorChanged: relay(async () => undefined),
  });
}

function installLegacyTabs({ api, tabs, runtime, relay, define }: ApiContext): void {
  const nativeExecute = tabs.executeScript as (...args: unknown[]) => void;
  const queryTabs = (query: Details, windowId: unknown) =>
    api.queryTabs({ ...query, ...(typeof windowId === 'number' ? { windowId } : { currentWindow: true }) });
  // Chromium ends the extension's process when tabs.executeScript comes without a tab, which Chrome allows.
  const target = async (args: unknown[]): Promise<[tabId: number, details: Details]> => {
    const details = objectOf(args.find((arg) => typeof arg === 'object' && arg !== null));
    if (typeof args[0] === 'number') return [args[0], details];
    const [active] = await queryTabs({ active: true }, undefined);
    if (!active) throw new Error('No active tab.');
    return [(active as { id: number }).id, details];
  };
  const execute = (tabId: number, details: Details) =>
    new Promise<unknown>((resolve, reject) => {
      nativeExecute.call(tabs, tabId, details, (results: unknown) => {
        const { message } = objectOf(runtime.lastError);
        if (typeof message === 'string') reject(new Error(message));
        else resolve(results);
      });
    });
  define(tabs, 'executeScript', (...args: unknown[]) => {
    const callback = args.find((arg) => typeof arg === 'function') as (() => void) | undefined;
    if (!callback) return target(args).then(([tabId, details]) => execute(tabId, details));
    target(args).then(
      ([tabId, details]) => nativeExecute.call(tabs, tabId, details, callback),
      (error: unknown) => {
        console.error(error);
        callback();
      },
    );
    return undefined;
  });

  // Electron can add a user style sheet only to the main frame, so other frames get theirs from the extension's own
  // content script world, where it counts as a sheet of the page.
  const frameSheet = (css: string, insert: boolean, skipTop: boolean) => `(() => {
    if (${skipTop} && window === top) return;
    const css = ${JSON.stringify(css)};
    const sheets = (globalThis.__yalqenSheets ??= new Map());
    const known = sheets.get(css);
    if (Boolean(known) === ${insert}) return;
    if (known) {
      sheets.delete(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets].filter((sheet) => sheet !== known);
      return;
    }
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    sheets.set(css, sheet);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  })()`;
  const style = (method: 'insertCSS' | 'removeCSS') =>
    relay(async (args) => {
      const [tabId, { code, file, frameId, allFrames, matchAboutBlank, cssOrigin }] = await target(args);
      const css =
        typeof file === 'string'
          ? await (await fetch((runtime.getURL as (path: string) => string)(file))).text()
          : String(code ?? '');
      if (!frameId) await api.tabCall(method, [tabId, { code: css, cssOrigin }]);
      if (!frameId && allFrames !== true) return;
      await execute(tabId, {
        code: frameSheet(css, method === 'insertCSS', !frameId),
        ...(frameId ? { frameId } : { allFrames: true }),
        ...(matchAboutBlank === true ? { matchAboutBlank } : {}),
        runAt: 'document_start',
      });
    });
  define(tabs, 'insertCSS', style('insertCSS'));
  define(tabs, 'removeCSS', style('removeCSS'));
  define(
    tabs,
    'getSelected',
    relay(async ([windowId]) => (await queryTabs({ active: true }, windowId))[0]),
  );
  define(
    tabs,
    'getAllInWindow',
    relay(([windowId]) => queryTabs({}, windowId)),
  );
}

function installPageAction({ chromeApi, manifest, define }: ApiContext): void {
  if (!manifest.page_action) return;
  const action = objectOf(chromeApi.action);
  define(chromeApi, 'pageAction', {
    show: action.enable,
    hide: action.disable,
    ...Object.fromEntries(
      ['setTitle', 'getTitle', 'setIcon', 'setPopup', 'getPopup', 'onClicked'].map((name) => [name, action[name]]),
    ),
  });
}

// Preloads run in the main frame only, but extensions build pages out of frames, like the uBlock Origin dashboard. Such
// a frame shares this page's process and origin, so it gets the APIs from here as soon as its document exists, which is
// before any of its scripts arrives.
function installFrames({ chromeApi, defined }: ApiContext): void {
  type FrameWindow = Window & { chrome?: Record<string, unknown>; browser?: Record<string, unknown> };
  const seen = new WeakSet<Document>();
  const fill = (frame: FrameWindow) => {
    const names = Object.keys(chromeApi);
    for (const [target, key, value] of defined) {
      const name = target === chromeApi ? null : names.find((each) => chromeApi[each] === target);
      if (name === undefined) continue;
      for (const root of new Set([frame.chrome, frame.browser])) {
        const object = name === null ? root : root?.[name];
        if (object && typeof object === 'object' && object !== target)
          Object.defineProperty(object, key, { value, configurable: true, enumerable: true, writable: true });
      }
    }
  };
  const documentOf = (frame: Window) => {
    try {
      return frame.document;
    } catch {
      return null; // A page of another origin.
    }
  };
  const reach = (frame: Window) => {
    const root = documentOf(frame);
    if (!root || seen.has(root)) return;
    seen.add(root);
    fill(frame);
    // The next document takes over right after this event, and a message arrives before anything it loads.
    frame.addEventListener('pagehide', () => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        reach(frame);
      };
      port2.postMessage(null);
    });
    watch(frame, root);
  };
  // Goes by windows and never by elements: an element first touched from this page belongs to this page's world for good,
  // so `instanceof Element` turns false inside its own frame.
  const watch = (parent: Window, root: Document) => {
    const reachAll = () => {
      for (let index = 0; index < parent.length; index++) reach(parent[index] as Window);
    };
    reachAll();
    new MutationObserver(reachAll).observe(root, { childList: true, subtree: true });
  };
  watch(window, document);
}

// chrome.extension.getViews: every page of the extension adds its window to a list that the background page holds.
function installViews({ api, chromeApi, define }: ApiContext): void {
  const extension = chromeApi.extension as Details | undefined;
  if (!extension || typeof extension.getViews === 'function') return;
  type View = { window: unknown; type: 'popup' | 'tab'; tabId: number };
  const key = Symbol.for('yalqen.extensionViews');
  const background = () =>
    (extension.getBackgroundPage as (() => Record<symbol, Set<View>> | null) | undefined)?.() ?? null;
  const views = () => {
    const page = background();
    return page ? (page[key] ??= new Set<View>()) : null;
  };
  define(extension, 'getViews', (filter?: unknown) => {
    const { type, tabId } = objectOf(filter);
    const page = background();
    const found = [...(views() ?? [])].filter(
      (view) => (type === undefined || view.type === type) && (tabId === undefined || view.tabId === tabId),
    );
    return [...(page && type === undefined && tabId === undefined ? [page] : []), ...found.map((view) => view.window)];
  });
  if (background() === (globalThis as unknown)) return;
  api.currentTab().then(
    (tab) => {
      const id = objectOf(tab).id;
      const view: View = { window: globalThis, type: tab ? 'tab' : 'popup', tabId: typeof id === 'number' ? id : -1 };
      views()?.add(view);
      addEventListener('pagehide', () => views()?.delete(view));
    },
    () => {},
  );
}
