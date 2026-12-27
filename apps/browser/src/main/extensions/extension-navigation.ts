import { webFrameMain, type WebContents, type WebFrameMain } from 'electron';
import { fragmentOnly, type ExtensionBridgeEvent } from '../../shared/extension-bridge.js';

// Chrome numbers the main frame 0 and other frames by frame tree node id, like scripting.executeScript does.
const frameIdOf = (frame: WebFrameMain | null | undefined) => (frame?.parent ? frame.frameTreeNodeId : 0);
export const framePosition = (frame: WebFrameMain) => ({
  frameId: frameIdOf(frame),
  parentFrameId: frame.parent ? frameIdOf(frame.parent) : -1,
});

export function frameList(contents: WebContents): Record<string, unknown>[] {
  return contents.mainFrame.framesInSubtree.map((frame) => ({
    ...framePosition(frame),
    processId: frame.osProcessId,
    url: frame.url,
    errorOccurred: false,
    frameType: frame.parent ? 'sub_frame' : 'outermost_frame',
    documentLifecycle: 'active',
  }));
}

const COMMITTED = { transitionType: 'link', transitionQualifiers: [] };

/** Reports the webNavigation events of a page for as long as the page is a tab. */
export function watchNavigation(
  contents: WebContents,
  isTab: () => boolean,
  emit: (name: ExtensionBridgeEvent, event: Record<string, unknown>) => void,
): void {
  const report = (
    name: ExtensionBridgeEvent,
    frame: WebFrameMain | null | undefined,
    details: Record<string, unknown> = {},
  ) => {
    if (!isTab() || !frame || frame.isDestroyed()) return;
    emit(name, {
      tabId: contents.id,
      url: frame.url,
      ...framePosition(frame),
      timeStamp: Date.now(),
      ...details,
    });
  };
  const frameOf = (isMainFrame: boolean, processId: number, routingId: number) =>
    isMainFrame ? contents.mainFrame : webFrameMain.fromId(processId, routingId);

  contents.on('did-start-navigation', ({ url, isMainFrame, isSameDocument, frame }) => {
    if (!isSameDocument) report('webNavigation.onBeforeNavigate', isMainFrame ? contents.mainFrame : frame, { url });
  });
  const lastUrls = new Map<number, string>();
  contents.on('did-frame-navigate', (_event, url, _code, _status, isMainFrame, processId, routingId) => {
    const frame = frameOf(isMainFrame, processId, routingId);
    lastUrls.set(frameIdOf(frame), url);
    report('webNavigation.onCommitted', frame, { url, ...COMMITTED });
  });
  contents.on('did-navigate-in-page', (_event, url, isMainFrame, processId, routingId) => {
    const frame = frameOf(isMainFrame, processId, routingId);
    const key = frameIdOf(frame);
    const name = fragmentOnly(lastUrls.get(key), url)
      ? 'webNavigation.onReferenceFragmentUpdated'
      : 'webNavigation.onHistoryStateUpdated';
    lastUrls.set(key, url);
    report(name, frame, { url, ...COMMITTED });
  });
  contents.on('dom-ready', () => report('webNavigation.onDOMContentLoaded', contents.mainFrame));
  // shortcut: a subframe whose frame object is replaced mid-load (process swap) may miss onDOMContentLoaded.
  contents.on('frame-created', (_event, { frame }) => {
    if (frame?.parent) frame.on('dom-ready', () => report('webNavigation.onDOMContentLoaded', frame));
  });
  contents.on('did-frame-finish-load', (_event, isMainFrame, processId, routingId) =>
    report('webNavigation.onCompleted', frameOf(isMainFrame, processId, routingId)),
  );
  contents.on('did-fail-load', (_event, _code, error, url, isMainFrame, processId, routingId) =>
    report('webNavigation.onErrorOccurred', frameOf(isMainFrame, processId, routingId), { url, error }),
  );
}
