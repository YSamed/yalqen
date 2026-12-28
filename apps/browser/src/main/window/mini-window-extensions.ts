import { PEEK_HEADER } from '../../shared/link-peek.js';
import { ExtensionActions } from './extension-actions.js';
import type { PeekExtensions } from './link-peek.js';
import type { MiniWindow } from './mini-window.js';
import type { AppContext } from './window-context.js';

/** A mini window as the extension host sees it: one tab in a window of its own. */
export interface ExtensionMiniWindow extends MiniWindow {
  openAction(extensionId: string): void;
  openActionPopup(url: string): void;
}

// The page of a mini window is a tab to extensions, and whatever they open goes to the main window.
export function miniWindowExtensions(
  mini: MiniWindow,
  app: ConstructorParameters<typeof ExtensionActions>[1] & Pick<AppContext, 'openMainTab' | 'openSettings'>,
  watch: (mini: ExtensionMiniWindow) => void,
): PeekExtensions {
  const { window, contents } = mini;
  const actions = new ExtensionActions(
    {
      window,
      mini: true,
      isPrivate: false,
      isDeveloper: false,
      sidePanelExtension: null,
      tabs: {
        activeContents: () => (contents.isDestroyed() ? null : contents),
        get activeUrl() {
          return contents.isDestroyed() ? '' : contents.getURL();
        },
        open: (url) => app.openMainTab(url),
        openSettings: (pane) => app.openSettings(pane),
      },
    },
    app,
    () => ({ x: 0, y: 0, width: window.getContentBounds().width, height: PEEK_HEADER }),
  );
  watch({
    ...mini,
    openAction: (extensionId) => actions.openExtensionAction(extensionId),
    openActionPopup: (url) => actions.openExtensionActionPopup(url),
  });
  return {
    available: () => app.extensions.actions().length > 0,
    openMenu: (anchor) => actions.openExtensionsMenu(anchor),
  };
}
