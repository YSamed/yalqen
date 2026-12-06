import { WebContentsView, type BaseWindow } from 'electron';

export function createOverlayView(preload?: string): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      preload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // A freshly loaded overlay (hover preview, tooltip) would otherwise take keyboard focus from the page; interactive overlays focus themselves.
      focusOnNavigation: false,
    },
  });
  view.setBackgroundColor('#00000000');
  view.webContents.on('will-navigate', (event) => event.preventDefault());
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return view;
}

// Each hidden overlay keeps its own renderer process (about 16 MB), so an unused one closes and reloads on next use.
export const OVERLAY_IDLE_MS = 60_000;

export function closeWhenIdle(timer: NodeJS.Timeout | null, close: () => void): NodeJS.Timeout {
  if (timer) clearTimeout(timer);
  const next = setTimeout(close, OVERLAY_IDLE_MS);
  next.unref();
  return next;
}

export function raiseToTop(window: BaseWindow, view: WebContentsView): void {
  const children = window.contentView.children;
  if (children[children.length - 1] !== view) window.contentView.addChildView(view);
}
