import { dialog, type BaseWindow, type Rectangle } from 'electron';
import { accentHex } from '../../shared/accent.js';
import { t } from '../../shared/i18n.js';
import { spaceForUrl } from '../../shared/space-rules.js';
import { startupPages } from '../../shared/startup-pages.js';
import { webAppContains } from '../../shared/web-apps.js';
import { DEFAULT_SPACE_ID } from '../../shared/workspaces.js';
import type { WebAppStore } from '../library/web-apps.js';
import type { takeDamagedFiles } from '../storage/json-file.js';
import { createPageView } from '../tabs/page-view.js';
import { pinnedOnly, type SavedSession } from '../tabs/persistence.js';
import { openMiniWindow } from '../window/mini-window.js';
import { miniWindowExtensions, type ExtensionMiniWindow } from '../window/mini-window-extensions.js';
import { createOverlayView } from '../window/overlay-view.js';
import type { AppContext, YalqenWindow } from '../window/window.js';
import type { ExternalUrlInbox } from './external-urls.js';
import { miniWindowUrl } from './launch.js';
import { preloadPath, rendererPath } from './paths.js';

interface StartupOptions {
  saved: SavedSession | null;
  mainWindow(): YalqenWindow | null;
  shownMainBounds(): Rectangle | null;
  externalUrls: Pick<ExternalUrlInbox, 'deliverTo'>;
  webAppStore: Pick<WebAppStore, 'list'>;
  /** A web app opens next, so a launch with nothing to show needs no empty window. */
  webAppFollows?: boolean;
  watchMiniWindow(mini: ExtensionMiniWindow): void;
}

export function openStartupWindows(
  context: Pick<AppContext, 'icon' | 'httpsOnly' | 'workspaces' | 'openWindow' | 'settings'> &
    Parameters<typeof miniWindowExtensions>[1],
  { saved, mainWindow, shownMainBounds, externalUrls, webAppStore, webAppFollows, watchMiniWindow }: StartupOptions,
): void {
  const { settings, daily, icon: appIcon, httpsOnly, workspaces, openWindow } = context;
  const restoring = settings.get().startupBehavior === 'restore' || saved?.resume === true;
  const savedWindows = saved?.windows ?? [];
  const restored = (restoring ? savedWindows : savedWindows.map(pinnedOnly)).filter((window) => window.tabs.length > 0);
  const openMini = (url: string) =>
    openMiniWindow(url, {
      page: rendererPath('peek.html'),
      icon: appIcon,
      colors: () => {
        const { accentColor, frameTheme } = settings.get();
        return { accent: accentHex(accentColor), tint: frameTheme.colors[0] ?? null };
      },
      createPageView: () => createPageView(preloadPath('page-preload'), daily),
      createOverlay: () => createOverlayView(preloadPath('peek-preload')),
      upgradeHttp: (target) => httpsOnly.upgrade(target),
      large: settings.get().largeMiniWindow,
      around: shownMainBounds,
      attachExtensions: (mini) => miniWindowExtensions(mini, context, watchMiniWindow),
      onPromote: (page) => {
        const window = mainWindow() ?? openWindow({});
        const id = window.tabs.adoptView(page.view, page, 'active');
        window.focus();
        return (details) => window.tabs.answerWindowOpen(id, details);
      },
    });
  const routeExternal = (url: string | undefined, external: readonly string[]) =>
    url !== undefined && external.includes(url)
      ? (spaceForUrl(settings.get().spaceRules, url, [
          DEFAULT_SPACE_ID,
          ...workspaces.spaces().map((space) => space.id),
        ]) ?? undefined)
      : undefined;
  const openExternal = (urls: string[], external: readonly string[] = [...urls]) => {
    const main = mainWindow();
    const reusable = main && !main.window.isDestroyed() ? main : null;
    const first = reusable ? undefined : urls.shift();
    const window = reusable ?? openWindow({ url: first, space: routeExternal(first, external) });
    for (const url of urls) window.tabs.open(url, { space: routeExternal(url, external) });
    window.focus();
  };
  const external = externalUrls.deliverTo((urls) => {
    const mini = miniWindowUrl(urls, settings.get().miniWindow);
    if (mini) openMini(mini);
    else openExternal(urls);
  });
  const launchUrls = [
    ...startupPages(settings.get().startupBehavior, settings.get().startupUrls, saved?.resume === true),
    ...external,
  ];
  const [first, ...rest] = launchUrls;
  if (restored.length === 0 && (first || !webAppFollows))
    openWindow(first ? { url: first, space: routeExternal(first, external) } : {});
  restored.forEach((window, index) => {
    const url = !restoring && index === restored.length - 1 ? first : undefined;
    openWindow({
      saved: window,
      webApp: webAppStore
        .list()
        .find((app) => app.id === window.webAppId && window.tabs.every((tab) => webAppContains(app.scope, tab.url))),
      url,
      space: routeExternal(url, external),
    });
  });
  if (restoring && restored.length > 0 && first) openExternal([first, ...rest], external);
  else if (rest.length > 0) openExternal(rest, external);
}

// Tells the user which saved files were damaged, and which of them came back from their backup copy.
export function reportDamagedFiles(window: BaseWindow, { restored, lost }: ReturnType<typeof takeDamagedFiles>): void {
  if (restored.length + lost.length === 0) return;
  void dialog.showMessageBox(window, {
    type: 'warning',
    message: t('storage.damagedTitle'),
    detail: [
      ...(restored.length ? [t('storage.damagedRestored', { files: restored.join(', ') })] : []),
      ...(lost.length ? [t('storage.damagedLost', { files: lost.join(', ') })] : []),
    ].join('\n\n'),
  });
}
