import type { BaseWindow, IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron';
import { passwordOrigin } from './passwords.js';

/** The origin of the page asking for saved data: its own main frame only, and never an address with sign-in details. */
export function fillOrigin({ sender, senderFrame }: IpcMainInvokeEvent): string | null {
  if (!senderFrame || senderFrame !== sender.mainFrame) return null;
  const url = URL.parse(senderFrame.url);
  return url && !url.username && !url.password ? passwordOrigin(url.href) : null;
}

export interface PageChoice {
  contents: WebContents;
  frame: WebFrameMain | null;
  parent: BaseWindow;
  // Pages that already have a picker open, so a second request from the same page is refused.
  choosing: WeakSet<WebContents>;
  // Whether the page still has the origin it had when it asked.
  stillPermitted: () => boolean;
}

// Runs a picker the page asked for. `current` turns false once the page navigates, closes or changes origin, so an
// answer chosen for one page never reaches another. Any failure counts as no choice.
export async function choose<T>(
  { contents, frame, parent, choosing, stillPermitted }: PageChoice,
  run: (current: () => boolean) => Promise<T | null>,
): Promise<T | null> {
  const url = contents.getURL();
  let navigated = false;
  const navigation = (event: Electron.Event & { isMainFrame: boolean }) => {
    if (event.isMainFrame) navigated = true;
  };
  const current = () =>
    !contents.isDestroyed() &&
    !parent.isDestroyed() &&
    !navigated &&
    contents.getURL() === url &&
    frame === contents.mainFrame &&
    stillPermitted();
  contents.on('did-start-navigation', navigation);
  choosing.add(contents);
  try {
    return await run(current);
  } catch {
    return null;
  } finally {
    contents.off('did-start-navigation', navigation);
    choosing.delete(contents);
  }
}
