import { BaseWindow, screen, type Rectangle, type WebContentsView } from 'electron';
import { PEEK_HEADER } from '../../shared/link-peek.js';
import type { PeekColors } from '../../shared/types.js';
import { IS_MAC } from '../platform.js';
import { centeredBounds } from './centered-bounds.js';
import { LinkPeek, type PeekedPage, type WindowOpener } from './link-peek.js';
import { themeNativeTitleBar } from './native-title-bar.js';

const WIDTH = 480;
const HEIGHT = 680;
// A link from another app opens almost as large as the browser window, over it.
const OVER_WINDOW = 0.9;
const OVER_SCREEN = 0.8;

// Centered on the main window when there is one shown, else on the screen; never smaller than before nor off screen.
export function miniWindowBounds(around: Rectangle | null, workArea: Rectangle): Rectangle {
  const base = around ?? workArea;
  const share = around ? OVER_WINDOW : OVER_SCREEN;
  const width = Math.max(WIDTH, Math.round(base.width * share));
  const height = Math.max(HEIGHT, Math.round(base.height * share));
  return centeredBounds(width, height, base, workArea);
}

export interface MiniWindowHost {
  page: string;
  icon: string;
  colors: () => PeekColors;
  createPageView: () => WebContentsView;
  createOverlay: () => WebContentsView;
  upgradeHttp: (url: string) => string | null;
  onPromote: (page: PeekedPage) => WindowOpener;
  // The browser window the link opens over, or null when none is shown.
  around: () => Rectangle | null;
}

export function openMiniWindow(url: string, host: MiniWindowHost): void {
  const around = host.around();
  const display = around
    ? screen.getDisplayMatching(around)
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const window = new BaseWindow({
    ...miniWindowBounds(around, display.workArea),
    minWidth: 320,
    minHeight: 400,
    title: 'Yalqen',
    icon: host.icon,
    ...(IS_MAC && { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: (PEEK_HEADER - 14) / 2 } }),
  });
  themeNativeTitleBar(window);
  // Opened from another app, the window must be key, or activation raises the last main window over it.
  window.focus();
  const peek = new LinkPeek({
    window,
    page: host.page,
    docked: true,
    colors: host.colors,
    area: () => {
      const { width, height } = window.getContentBounds();
      return { x: 0, y: 0, width, height };
    },
    createOverlay: host.createOverlay,
    createPageView: () => {
      const view = host.createPageView();
      view.webContents.on('before-input-event', (event, input) => {
        const modifier = IS_MAC ? input.meta : input.control;
        if (window.isDestroyed() || input.type !== 'keyDown' || !modifier || input.key.toLowerCase() !== 'w') return;
        event.preventDefault();
        window.close();
      });
      return view;
    },
    upgradeHttp: host.upgradeHttp,
    onPromote: (page) => {
      const openWindow = host.onPromote(page);
      window.close();
      return openWindow;
    },
    onClosed: () => {
      if (!window.isDestroyed()) window.close();
    },
  });
  window.on('resize', () => peek.relayout());
  window.once('closed', () => peek.close());
  peek.open(url, false, { tabId: null, url });
}
