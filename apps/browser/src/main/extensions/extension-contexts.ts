import type { Session, WebContents } from 'electron';
import { extensionIdOf } from '../../shared/extension-bridge.js';
import { objectOf } from '../../shared/untyped.js';
import type { ExtensionBridgeHost } from './extension-bridge-host.js';

const FILTERS = Object.entries({
  contextTypes: 'contextType',
  contextIds: 'contextId',
  tabIds: 'tabId',
  windowIds: 'windowId',
  frameIds: 'frameId',
  documentUrls: 'documentUrl',
  documentOrigins: 'documentOrigin',
});

interface ContextSources {
  session: Session;
  pages: readonly WebContents[];
  host: Pick<ExtensionBridgeHost, 'viewType' | 'windowId'>;
}

// Electron's own runtime.getContexts hits a NOTREACHED for Yalqen's popup and panel views and leaves them out.
export function extensionContexts(
  extensionId: string,
  raw: unknown,
  { session, pages, host }: ContextSources,
): Record<string, unknown>[] {
  const contexts: Record<string, unknown>[] = [];
  const scope = `chrome-extension://${extensionId}/`;
  if (Object.values(session.serviceWorkers.getAllRunning()).some((worker) => worker.scope === scope))
    contexts.push({
      contextType: 'BACKGROUND',
      contextId: `${extensionId}-background`,
      tabId: -1,
      windowId: -1,
      frameId: -1,
      incognito: false,
    });
  for (const contents of pages) {
    const url = contents.getURL();
    if (extensionIdOf(url) !== extensionId) continue;
    const type = host.viewType(contents) ?? 'OFFSCREEN_DOCUMENT';
    contexts.push({
      contextType: type,
      contextId: `${extensionId}-${contents.id}`,
      tabId: type === 'TAB' ? contents.id : -1,
      windowId: type === 'OFFSCREEN_DOCUMENT' ? -1 : host.windowId(contents),
      frameId: 0,
      documentUrl: url,
      documentOrigin: new URL(url).origin,
      incognito: false,
    });
  }
  const filter = objectOf(raw);
  return contexts.filter(
    (context) =>
      FILTERS.every(([list, key]) => {
        const wanted = filter[list];
        return !Array.isArray(wanted) || wanted.includes(context[key]);
      }) &&
      (typeof filter.incognito !== 'boolean' || filter.incognito === context.incognito),
  );
}
