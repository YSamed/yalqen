import { dialog } from 'electron';
import { getLocale, t } from '../../shared/i18n.js';
import { preloadPath } from '../app/paths.js';
import { keepsAwake } from '../tabs/keep-awake.js';
import { permissionOrigin } from '../privacy/permissions.js';
import { exportBookmarksWithDialog, importBookmarksWithDialog } from './import-dialogs.js';
import { darkApplies, darkMayApply } from '../library/boosts.js';
import { readingUrl } from '../../shared/reading-list.js';
import { activeProxyServer } from '../../shared/proxy.js';
import { reducedMotion } from './tab-tear-ghost.js';
import type { YalqenWindow } from './window.js';
import type { AppContext } from './window-context.js';
import type { TabManagerOptions } from '../tabs/tab-manager-options.js';

type WindowTabEvents = Pick<
  TabManagerOptions,
  | 'onPagePress'
  | 'spaceIds'
  | 'onChange'
  | 'onCleaning'
  | 'onPageSwipe'
  | 'onNewTabSearch'
  | 'onHtmlFullScreenChange'
  | 'onContextMenu'
  | 'onPeek'
>;

// The owner is still being constructed. Read its tabs only when an event fires.
export function windowTabOptions(owner: YalqenWindow, app: AppContext, events: WindowTabEvents): TabManagerOptions {
  return {
    ...events,
    window: owner.window,
    pagePreload: preloadPath('page-preload'),
    pageTheme: app.pageTheme,
    newTabMarkColor: (space) => owner.accent(space),
    closed: app.closedTabs,
    onClosedChanged: () => app.onClosedTabsChange(),
    openSettings: (pane) => app.openSettings(pane),
    privateWindow: owner.isPrivate,
    webAppScope: owner.webApp?.scope,
    onAppExternal: (url) => {
      const safe = readingUrl(url);
      if (safe) app.openWindow({ url: safe, from: owner });
    },
    session: app.daily,
    privateSession: app.privateBrowsing,
    developerSession: app.developer,
    developerWindow: owner.isDeveloper,
    tabModes: () => app.settings.get().tabModes,
    autoDeveloperMode: () => app.settings.get().autoDeveloperMode,
    onPrivateEnded: () => app.onPrivateTabsClosed(),
    onAppLink: (contents, url, isPrivate) => app.openAppLink(contents, url, isPrivate),
    mayFocusPage: () => !app.commandBar.isOpenIn(owner.window) && !app.findBar.isOpenIn(owner.window),
    onDeveloperEnded: () => app.onDeveloperTabsClosed(),
    confirmUnload: (tab) => {
      owner.tabs.activate(tab.id);
      return (
        dialog.showMessageBoxSync(owner.window, {
          type: 'question',
          message: t('window.unsavedChanges'),
          detail: t('window.unsavedChangesDetail'),
          buttons: [t('window.stay'), t('window.leave')],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        }) === 1
      );
    },
    confirmUnresponsive: (title) =>
      app.confirmDialog.confirm(
        owner.window,
        {
          icon: 'close',
          title: t('window.unresponsiveTitle'),
          message: t('window.unresponsiveMessage'),
          items: [title],
          confirmLabel: t('window.closeAnyway'),
          cancelLabel: t('window.cancel'),
          danger: true,
        },
        owner.tabs.activeContents() ?? undefined,
      ),
    freezeBackground: () => app.settings.get().discardAfterMinutes > 0,
    reducedMotion,
    keepAwake: (url) => keepsAwake(app.settings.get().keepAwakeSites, url),
    openLinksInBackground: () => app.settings.get().openLinksInBackground,
    pinnedTabsStayHome: () => app.settings.get().pinnedTabsStayHome,
    pinnedTilesOnly: () => app.settings.get().pinnedTilesOnly,
    linkPeek: () => app.settings.get().linkPeek,
    isFavorite: (url) => app.favorites.has(url),
    pictureInPicture: () => app.settings.get().pictureInPicture,
    spaceSeed: (id) => app.workspaces.open(id),
    sharedActivity: (link) => app.sharedTabActivity(owner, link),
    spaceSession: (id) => app.spaceSession(id),
    onRepoPrompt: (action) => app.repoPrompt.respond(action),
    onDefaultBrowserCard: (action) => app.defaultBrowserCard(action),
    onArchiveOffer: (action) => app.archiveOffer(action),
    onVisit: (url, title, space) => app.library(space).history.visit(url, title),
    onVisitTitle: (id, title, space) => app.library(space).history.setTitle(id, title),
    onVisitFavicon: (id, faviconUrl, space) => app.library(space).history.setFavicon(id, faviconUrl),
    onHistoryDelete: (id, space) => app.library(space).history.remove(id),
    onHistoryClear: (space) => {
      app.library(space).history.clear();
      app.clearClosedTabs();
    },
    isBookmarked: (url, space) => app.library(space).bookmarks.has(url),
    darkStart: () => darkMayApply(app.settings.get()),
    siteDark: owner.isPrivate ? undefined : (url) => darkApplies(app.settings.get(), url),
    sitePrompt: (contents) => app.sitePrompts.badgeFor(contents),
    onPageCommand: (page, command, params, contents) => {
      if (page === 'bookmarks') {
        if (command === 'import')
          void importBookmarksWithDialog(owner.window, (file) => app.importBookmarks(file, owner.tabs.activeSpaceId));
        else if (command === 'export')
          void exportBookmarksWithDialog(owner.window, app.library(owner.tabs.activeSpaceId).bookmarks);
        else app.runBookmarksCommand(command, params, owner.tabs.activeSpaceId);
      } else app.runDownloadsCommand(command, params, contents);
    },
    onFindResult: (result) => app.findBar.showResult(owner.window, result),
    zoomFor: (url, isPrivate) => app.zoomFor(isPrivate).get(url),
    defaultZoom: () => app.settings.get().defaultZoom,
    hasOwnZoom: (url, isPrivate) => app.zoomFor(isPrivate).has(url),
    onZoom: (url, factor, isPrivate) => app.zoomFor(isPrivate).set(url, factor),
    readerStore: (isPrivate) => app.readerFor(isPrivate),
    hasCertificateException: (url) => app.certificates.hasException(url),
    certificateToken: (url) => app.certificates.tokenFor(url),
    onCertificateProceed: (token, url) => app.certificates.proceed(token, url),
    popupsAllowed: (url, isPrivate, browsing) => {
      const origin = permissionOrigin(url);
      return origin !== null && app.permissionsFor(browsing, isPrivate)?.get(origin, 'popups') === 'allow';
    },
    upgradeHttp: (url) => app.httpsOnly.upgrade(url),
    newTabOverride: () => app.extensionBridge.newTabOverride(),
    httpsOnlyWarning: (https, http) => app.httpsOnly.warn(https, http),
    proxySource: () => {
      if (activeProxyServer(app.settings.get().proxy)) return 'setting';
      return app.extensionBridge.proxy.controller ? 'extension' : 'system';
    },
    onProceedHttp: (token, currentUrl) => app.httpsOnly.proceed(token, currentUrl),
    threatGuard: app.threatGuard,
    confirmHttpRedirect: async (url, contents) => {
      const options: Electron.MessageBoxOptions = {
        type: 'warning',
        message: t('window.httpRedirectMessage'),
        detail: t('window.httpRedirectDetail', { host: new URL(url).host }),
        buttons: [t('window.goBack'), t('window.continueWithHttp')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      };
      const asked = app.sitePrompts.askMessage(contents, options, {
        badge: ['warning'],
        icons: ['back', 'external'],
        detail: new URL(url).host,
      });
      const { response } = asked ? { response: await asked } : await dialog.showMessageBox(owner.window, options);
      if (response === 1) app.httpsOnly.allowHost(url);
      return response === 1;
    },
    requestRules: () => app.requestRules.list(),
    translation: () => {
      const locale = getLocale();
      return {
        enabled: app.settings.get().pageTranslation,
        language: locale === 'zh' || locale === 'pt' ? 'en' : locale,
      };
    },
    agentScope: (tab) => app.agentScope(tab.url, tab.isPrivate),
    agentTracing: () => app.settings.get().agentBridge && app.settings.get().agentTracing,
  };
}
