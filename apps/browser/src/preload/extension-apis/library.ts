import type { ApiContext, Listener } from './context.js';
import type { ExtensionBridgeEvent } from '../../shared/extension-bridge.js';

export function installLibrary({ api, chromeApi, permissions, settle, lastArgument, event, define }: ApiContext): void {
  const library = (namespace: string, methods: string[], events: Record<string, ExtensionBridgeEvent | undefined>) => {
    if (chromeApi[namespace] || !permissions.includes(namespace)) return;
    const members: Record<string, unknown> = Object.fromEntries(
      methods.map((method) => [
        method,
        (...args: unknown[]) =>
          settle(
            api.library(
              namespace,
              method,
              args.filter((arg) => typeof arg !== 'function'),
            ),
            lastArgument(args),
          ),
      ]),
    );
    for (const [name, bridged] of Object.entries(events)) {
      const registered = event(bridged);
      members[name] =
        namespace === 'history'
          ? {
              ...registered,
              addListener: (listener: Listener) => {
                registered.addListener(listener);
                api.library('history', 'listen', []).catch(() => {});
              },
            }
          : registered;
    }
    define(chromeApi, namespace, members);
  };
  library('history', ['search', 'getVisits', 'addUrl', 'deleteUrl', 'deleteRange', 'deleteAll'], {
    onVisited: 'history.onVisited',
    onVisitRemoved: 'history.onVisitRemoved',
  });
  library(
    'bookmarks',
    [
      'get',
      'getChildren',
      'getRecent',
      'getTree',
      'getSubTree',
      'search',
      'create',
      'move',
      'update',
      'remove',
      'removeTree',
    ],
    {
      onCreated: 'bookmarks.onCreated',
      onRemoved: 'bookmarks.onRemoved',
      onChanged: 'bookmarks.onChanged',
      onMoved: 'bookmarks.onMoved',
      onChildrenReordered: undefined,
      onImportBegan: undefined,
      onImportEnded: undefined,
    },
  );
  library(
    'downloads',
    [
      'download',
      'search',
      'pause',
      'resume',
      'cancel',
      'show',
      'showDefaultFolder',
      'erase',
      'getFileIcon',
      'removeFile',
      'acceptDanger',
      'setShelfEnabled',
      'setUiOptions',
    ],
    {
      onCreated: 'downloads.onCreated',
      onChanged: 'downloads.onChanged',
      onErased: 'downloads.onErased',
    },
  );
}
