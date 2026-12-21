import { ConfirmDialog } from '../window/confirm-dialog.js';
import { AutofillPicker } from '../window/autofill-picker.js';
import { ImportScreen } from '../window/import-screen.js';
import { WhatsNewCard, type WhatsNewKind } from '../window/whats-new-card.js';
import { CommandBar } from '../address-bar/command-bar.js';
import { FindBar } from '../window/find-bar.js';
import { importBrowser } from '../library/browser-import.js';
import { accentHex } from '../../shared/accent.js';
import type { AppContext, YalqenWindow } from '../window/window.js';
import { preloadPath, rendererPath } from './paths.js';

interface OverlayOptions extends Pick<AppContext, 'settings' | 'importBookmarks' | 'importHistory'> {
  windows: readonly YalqenWindow[];
  activeSpace(): string;
  onClosed(kind: WhatsNewKind): void;
  onInstall(): void;
}

export function createWindowOverlays({
  windows,
  settings,
  activeSpace,
  importBookmarks,
  importHistory,
  onClosed,
  onInstall,
}: OverlayOptions) {
  const commandBar = new CommandBar({
    preload: preloadPath('command-preload'),
    page: rendererPath('command.html'),
  });
  const findBar = new FindBar({
    preload: preloadPath('find-preload'),
    page: rendererPath('find.html'),
  });
  const confirmDialog = new ConfirmDialog({
    preload: preloadPath('confirm-preload'),
    page: rendererPath('confirm.html'),
    accent: () => accentHex(settings.get().accentColor),
    tint: (base) => windows.find((window) => window.window === base)?.menuTint() ?? null,
  });
  const autofillPicker = new AutofillPicker({
    preload: preloadPath('autofill-picker-preload'),
    page: rendererPath('autofill-picker.html'),
    accent: () => accentHex(settings.get().accentColor),
    tint: (base) => windows.find((window) => window.window === base)?.menuTint() ?? null,
  });
  const importScreen = new ImportScreen({
    preload: preloadPath('import-preload'),
    page: rendererPath('import.html'),
    run: (name) => {
      const space = activeSpace();
      return importBrowser(name, {
        importBookmarks: (file) => importBookmarks(file, space),
        importHistory: (file) => importHistory(file, space),
      });
    },
    pageArea: (base) => windows.find((window) => window.window === base)?.pageBounds ?? null,
  });
  const whatsNew = new WhatsNewCard({
    preload: preloadPath('whats-new-preload'),
    page: rendererPath('whats-new.html'),
    pageArea: (base) => {
      const owner = windows.find((window) => window.window === base);
      return owner && !owner.isPageFullScreen() ? owner.pageBounds : null;
    },
    colors: (base) => {
      const owner = windows.find((window) => window.window === base);
      return { accent: owner?.accent() ?? accentHex(settings.get().accentColor), tint: owner?.menuTint() ?? null };
    },
    onClosed,
    onInstall,
  });
  return { commandBar, findBar, confirmDialog, autofillPicker, importScreen, whatsNew };
}
