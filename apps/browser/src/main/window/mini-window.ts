import { BaseWindow, screen, type Rectangle, type WebContents, type WebContentsView } from 'electron';
import { PEEK_HEADER } from '../../shared/link-peek.js';
import type { PeekColors } from '../../shared/types.js';
import { IS_MAC } from '../platform.js';
import { centeredBounds } from './centered-bounds.js';
import { LinkPeek, type PeekedPage, type PeekExtensions, type WindowOpener } from './link-peek.js';
import { themeNativeTitleBar } from './native-title-bar.js';

const WIDTH = 480;
const HEIGHT = 680;
const OVER_WINDOW = 0.9;
const OVER_SCREEN = 0.8;

// Almost as large as the browser window when one is shown, else as the screen; never smaller than usual nor off screen.
export function miniWindowBounds(around: Rectangle | null, workArea: Rectangle): Rectangle {
  const base = around ?? workArea;
  const share = around ? OVER_WINDOW : OVER_SCREEN;
  const width = Math.max(WIDTH, Math.round(base.width * share));
  const height = Math.max(HEIGHT, Math.round(base.height * share));
  return centeredBounds(width, height, base, workArea);
}

export function openingBounds({ large, around }: Pick<MiniWindowHost, 'large' | 'around'>): Partial<Rectangle> {
  if (!large) return { width: WIDTH, height: HEIGHT };
  const browser = around();
  const display = browser
    ? screen.getDisplayMatching(browser)
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  return miniWindowBounds(browser, display.workArea);
}

export interface MiniWindowHost {
  page: string;
  icon: string;
  colors: () => PeekColors;
  createPageView: () => WebContentsView;
  createOverlay: () => WebContentsView;
  upgradeHttp: (url: string) => string | null;
  onPromote: (page: PeekedPage) => WindowOpener;
  /** Whether it opens almost as large as the browser window. */
  large: boolean;
  /** The browser window it opens over, or null when none is shown. */
  around: () => Rectangle | null;
  // Called before the page loads anything, so extensions know its tab from the first request.
  attachExtensions: (mini: MiniWindow) => PeekExtensions;
}

export interface MiniWindow {
  window: BaseWindow;
  contents: WebContents;
}

export function openMiniWindow(url: string, host: MiniWindowHost): void {
  const window = new BaseWindow({
    ...openingBounds(host),
    minWidth: 320,
    minHeight: 400,
    title: 'Yalqen',
    icon: host.icon,
    ...(IS_MAC && { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: (PEEK_HEADER - 14) / 2 } }),
  });
  themeNativeTitleBar(window);
  // Opened from another app, the window must be key, or activation raises the last main window over it.
  window.focus();
  let extensions: PeekExtensions | null = null;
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
      extensions = host.attachExtensions({ window, contents: view.webContents });
      return view;
    },
    extensions: () => extensions,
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
