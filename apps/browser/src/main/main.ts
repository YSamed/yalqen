import './app/compile-cache.js';
import { bench } from './bench/bench.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  app,
  dialog,
  ipcMain,
  nativeTheme,
  session,
  shell,
  webContents,
  type Session,
  type WebContents,
} from 'electron';
import { ExtensionAccessController } from './extensions/extension-access-controller.js';
import { BOOKMARKS_URL } from '../shared/types.js';
import { AdBlocker } from './privacy/adblock.js';
import { SiteProtections } from './privacy/site-protections.js';
import { LocalThreatLists } from './privacy/threat-lists.js';
import { ThreatGuard } from './privacy/threat-guard.js';
import { installAgentConnections } from './app/agent-setup.js';
import { appFetch, browserFetch, onProxyLogin } from './app/browser-fetch.js';
import { benchPlanFromEnv, prepareBenchApp, runBench } from './bench/bench-driver.js';
import { importableBrowsers } from './library/browser-import.js';
import { createWindowOverlays } from './app/window-overlays.js';
import { createReleaseNotices } from './app/release-notices.js';
import { createWindowRegistry } from './app/window-registry.js';
import { createWindowLifecycle } from './app/window-lifecycle.js';
import { createProfileAccess } from './app/profile-access.js';
import { createPrivacyServices } from './app/privacy-services.js';
import { createQuit, offerRestart } from './app/quit-setup.js';
import { createFieldPicker, installFormFilling } from './app/form-filling.js';
import { installSitePermissions } from './app/site-permissions.js';
import { connectExtensionServices } from './app/extension-services.js';
import { createDataClearing, createImportChoices, createLibraryActions } from './app/library-actions.js';
import { createInternalPageServer } from './app/internal-page-data.js';
import { createPageActions } from './app/page-actions.js';
import { createSettingsUpdater } from './app/settings-updates.js';
import { settingsViewOf } from './app/settings-view.js';
import { runSpaceAction } from './app/space-actions.js';
import { openStores, saveStores } from './app/stores.js';
import { registerWindowIpc } from './window/window-ipc.js';
import { registerAgentPanelIpc } from './window/agent-panel-ipc.js';
import { setPageAccent } from './pages/responses.js';
import { accentHex } from '../shared/accent.js';
import { CertificateExceptions, handleCertificateErrors } from './privacy/certificates.js';
import { DEFAULT_DEVICE_ID } from './devtools/devices.js';
import { DownloadManager } from './library/download-manager.js';
import { ScreenshotWatcher } from './library/screenshot-watcher.js';
import { createExtensionHost } from './app/extension-host.js';
import { NetRequestRules } from './extensions/net-request.js';
import { InstallEvents } from './extensions/install-events.js';
import { ExtensionPermissionRequests } from './extensions/extension-permission-requests.js';
import { ExtensionMenus } from './extensions/extension-menus.js';
import { ExtensionProxyStore } from './extensions/extension-proxy.js';
import { ExtensionManager } from './extensions/extensions.js';
import { registerExtensionsIpc } from './extensions/extensions-ipc.js';
import { registerWebStoreApi } from './extensions/web-store-api.js';
import { serveInterface } from './pages/interface-pages.js';
import { localPageGate, localPageVerdict } from './pages/local-page-gate.js';
import { initializeLocalPages } from './pages/local-page-store.js';
import { registerInternalScheme } from './pages/internal-pages.js';
import { createBrowserSync } from './app/browser-sync.js';
import { HttpsOnly, hostResolverOptions } from './privacy/https-only.js';
import { ProxyControl, ProxySwitch, proxyConfig } from './privacy/proxy.js';
import { activeProxyServer } from '../shared/proxy.js';
import { isolateLocalPages } from './privacy/local-files.js';
import { chromeUserAgent } from './app/page-preferences.js';
import { ExternalUrlInbox } from './app/external-urls.js';
import { installAppBadge, refreshAppBadge } from './app/app-badge.js';
import { removeWidevine, widevineReady } from './app/widevine.js';
import { OFFERED_ARCHIVE_HOURS, archiveOfferCount, startAutoArchive } from './tabs/auto-archive.js';
import { startMemorySaver } from './tabs/memory-saver.js';
import { relayMemoryPressure } from './app/memory-pressure-relay.js';
import { takeDamagedFiles } from './storage/json-file.js';
import { startCrashLog } from './app/crash-log.js';
import { installAppMenu, type AppMenuHost } from './app/app-menu.js';
import { getLocale, pickLocale, setLocale, t } from '../shared/i18n.js';
import { quarantineFile } from './platform.js';
import { safeStorageCipher } from './privacy/password-handlers.js';
import { SiteStorageManager } from './privacy/site-storage.js';
import { installSiteStorageHandlers, observeStorageOrigins } from './privacy/site-storage-handlers.js';
import { installReadingListHandlers, notifyPages } from './library/reading-list-handlers.js';
import { WorkspaceStore } from './library/workspaces.js';
import { LiveFolderRefresher } from './library/live-folders.js';
import { installWorkspaceHandlers } from './library/workspace-handlers.js';
import { READING_LIST_URL, ReadingListChannel } from '../shared/reading-list.js';
import { DEFAULT_SPACE_ID, WorkspaceChannel, WORKSPACES_URL } from '../shared/workspaces.js';
import { darkApplies, migrateDarkOptOuts } from './library/boosts.js';
import { installBoosts } from './library/boost-handlers.js';
import { installEasels } from './library/easel-handlers.js';
import { WebAppController } from './app/web-app-controller.js';
import { systemLaunchers } from './app/web-app-launchers.js';
import { launchedWebApp } from './app/launch.js';
import { PermissionStore } from './privacy/permissions.js';
import { resolveSearchEngine } from './address-bar/search.js';
import { SettingsStore } from './app/settings.js';
import type { FolderSync } from './library/folder-sync.js';
import { ProfileRegistry, profileArguments, initializeProfile } from './app/profiles.js';
import { ProfileController } from './app/profile-controller.js';
import { broadcastExtensions, broadcastSettings } from './app/settings-page.js';
import { partitionDataProfile } from './privacy/profile-stores.js';
import { registerSettingsIpc } from './app/settings-ipc.js';
import {
  applyCookieBlocking,
  applyPageLanguage,
  eachSession,
  forgetSessionData,
  isRegularSession,
  openBrowsingSessions,
  openSpaceSession,
} from './app/sessions.js';
import { makeDefaultBrowser, refreshDefaultBrowser } from './app/default-browser.js';
import { ExchangeRates, RATES_ENDPOINT } from './address-bar/answers.js';
import { appIconPath, preloadPath, rendererPath } from './app/paths.js';
import { Updater, loadAutoUpdater, updatedByPackageManager } from './app/updater.js';
import { YalqenWindow, type AppContext, type WindowOptions } from './window/window.js';
import { SharedTabs } from './tabs/shared-tabs.js';
import type { TabManager } from './tabs/tabs.js';
import { openStartupWindows, reportDamagedFiles } from './app/startup-windows.js';
import { SettingsWindow } from './window/settings-window.js';
import { ReaderStore } from './pages/reader-store.js';
import { ZoomStore } from './tabs/zoom.js';

if (process.platform === 'linux' && app.commandLine.hasSwitch('no-sandbox')) {
  console.error('Yalqen requires the Chromium sandbox. Enable unprivileged user namespaces to run the AppImage.');
  app.exit(1);
}

const COMMAND_BAR_PREWARM_MS = 5000;
const WHATS_NEW_DELAY_MS = 1500;

bench?.mark('modules-loaded');
if (bench) prepareBenchApp();
const profileRoot = bench?.profile ?? path.join(app.getPath('appData'), 'yalqen-electron-prototype');

const appIcon = appIconPath();

registerInternalScheme();
isolateLocalPages();
app.setName('Yalqen');
// Windows ties notifications to the installer's shortcut through this id (electron-builder appId).
if (process.platform === 'win32') app.setAppUserModelId('com.yalqen.browser');
setLocale(pickLocale(app.getPreferredSystemLanguages()));

const selectedProfile = (() => {
  try {
    const registry = new ProfileRegistry(profileRoot, t('tabPanel.profilePersonal'));
    return { ...initializeProfile(registry, process.argv, app), registry };
  } catch {
    dialog.showErrorBox(t('profiles.failedTitle'), t('profiles.failed'));
    app.exit(1);
    return { primary: false, profile: { id: 'default', name: '' }, registry: null };
  }
})();
const profileRegistry = selectedProfile.registry!;
const primary = selectedProfile.primary;
const externalUrls = new ExternalUrlInbox(primary);

if (primary && !bench) startCrashLog();

const launchSettings = new SettingsStore(app.getPath('userData')).get();
// Before the app is ready, so the default session and every one after it start on the proxy.
const proxySwitch = new ProxySwitch(app.commandLine);
const extensionProxyStore = new ExtensionProxyStore(app.getPath('userData'));
proxySwitch.set(
  activeProxyServer(launchSettings.proxy) ? proxyConfig(launchSettings.proxy) : extensionProxyStore.config,
);
const chosenLanguage = launchSettings.interfaceLanguage;
if (chosenLanguage !== 'system')
  app.commandLine.appendSwitch('lang', chosenLanguage === 'pt' ? 'pt-BR' : chosenLanguage);
// The spare renderer (~60 MB) makes the next new page open sooner. Chromium skips making one while memory is low,
// and this feature ends the one it holds when memory runs low; on Linux the notice comes from relayMemoryPressure.
app.commandLine.appendSwitch('enable-features', 'SpareRendererForSitePerProcess,KillSpareRenderOnMemoryPressure');

function startBrowser(): void {
  const userData = app.getPath('userData');
  initializeLocalPages(userData);
  app.userAgentFallback = chromeUserAgent(app.userAgentFallback);
  const settings = new SettingsStore(userData);
  const proxy = new ProxyControl(settings.get().proxy, {
    contents: () => webContents.getAllWebContents(),
    proxySwitch,
    extension: extensionProxyStore.config,
    onStatus: () => broadcastView(),
  });
  proxy.addSession(app);
  proxy.addSession(session.defaultSession);
  app.on('session-created', (created) => proxy.addSession(created));
  app.on('web-contents-created', (_event, contents) => proxy.addContents(contents));
  serveInterface(session.defaultSession, path.dirname(rendererPath('index.html')));
  installAppBadge(() => settings.get().siteBadges);
  const sessions = openBrowsingSessions();
  const { daily, privateBrowsing, developer } = sessions;
  const threatLists = new LocalThreatLists(
    userData,
    () => settings.get().threatProtection,
    () => broadcastView(),
    browserFetch,
  );
  const threatGuard = new ThreatGuard(threatLists);
  // Electron keeps one onBeforeRequest listener per session, so the local document
  // redirect and the threat guard share the developer session's single listener.
  developer.webRequest.onBeforeRequest((details, callback) =>
    callback(localPageGate(details, false, threatGuard.blocked(details))),
  );
  const siteProtections = new SiteProtections(
    () => settings.get(),
    (patch) => updateSettings(patch),
  );
  const blockCookies = (blocked: boolean) =>
    applyCookieBlocking(sessions, blocked, (url, isPrivate) =>
      siteProtections.isAllowed('blockThirdPartyCookies', url, isPrivate),
    );
  const { interfaceLanguage } = settings.get();
  if (interfaceLanguage !== 'system') setLocale(interfaceLanguage);
  const stores = openStores(userData, settings);
  const { history, downloads, liveFolders, profileStores, closedTabStore, storageOrigins } = stores;
  const partitionSession = (partition: string) => sessions.spaces.get(partition) ?? session.fromPartition(partition);
  const workspaces = new WorkspaceStore(userData, (partition) => {
    forgetSessionData(partitionSession(partition));
    sessions.spaces.delete(partition);
    const profile = partitionDataProfile(partition);
    if (!profile) return;
    profileStores.forget(profile);
    downloads.removeProfile(profile);
  });
  const regularSessions = () => [daily, ...workspaces.storedPartitions().map(partitionSession)];
  const launchers = systemLaunchers(selectedProfile.profile.id);
  launchers?.refresh(stores.webAppStore.list());
  const webApps = new WebAppController({
    store: stores.webAppStore,
    launchers,
    icon: appIcon,
    askMessage: (contents, options, look) => sitePrompts.askMessage(contents, options, look),
    open: (webApp) => {
      openWindow({ url: webApp.startUrl, webApp });
    },
  });
  const certificates = new CertificateExceptions();
  const httpsOnly = new HttpsOnly(() => settings.get().httpsOnly);
  app.configureHostResolver(hostResolverOptions(settings.get().secureDns));
  bench?.mark('stores-loaded');
  let privatePermissions = new PermissionStore(null);
  let privateZoom = new ZoomStore(null, () => settings.get().defaultZoom);
  let privateReader = new ReaderStore(null);
  const profiles = createProfileAccess({
    sessions,
    workspaces,
    profileStores,
    privatePermissions: () => privatePermissions,
  });
  const { dataFor, libraryFor, libraryForSpace, permissionsFor } = profiles;

  const registry = createWindowRegistry();
  const { windows, ownerOf, owned, windowOf, mainWindow, pushState, reloadPages } = registry;
  const tabSets = () => windows.map((window) => window.tabs);
  const sharedTabs = new SharedTabs<TabManager>(
    () => windows.filter((window) => !window.isPrivate && !window.webApp).map((window) => window.tabs),
    () => settings.get().sameTabsEveryWindow && !quit.isQuitting,
  );
  let folderSync: FolderSync | null = null;
  const regularPage = (contents: WebContents) =>
    isRegularSession(sessions, contents.session) && registry.inRegularWindow(contents);
  const readingListChanged = () => {
    notifyPages(READING_LIST_URL, ReadingListChannel.changed);
    extensionBridge.readingListChanged();
  };
  installReadingListHandlers({
    store: (contents) => libraryFor(contents.session).readingList,
    owned,
    writable: regularPage,
    changed: readingListChanged,
  });
  migrateDarkOptOuts(stores.boostStore, settings);
  const boosts = installBoosts({
    store: stores.boostStore,
    owned,
    writable: regularPage,
    styled: regularPage,
    darkSite: (url) => darkApplies(settings.get(), url),
  });
  const easels = installEasels({
    store: stores.easelStore,
    owned,
    writable: regularPage,
    defaultName: () => t('easels.defaultName'),
  });
  const workspacesChanged = () => {
    notifyPages(WORKSPACES_URL, WorkspaceChannel.changed);
    for (const window of windows) window.spacesChanged();
    broadcastView();
    folderSync?.changed();
  };
  installWorkspaceHandlers({
    store: workspaces,
    owned,
    writable: regularPage,
    snapshot: (contents) => {
      const tabs = ownerOf(contents)?.tabs;
      return tabs?.toSavedWindow(tabs.activeSpaceId) ?? null;
    },
    open: (saved) => {
      openWindow({ saved });
    },
    changed: workspacesChanged,
  });
  const openMainTab = (url: string) => {
    const window = mainWindow() ?? openWindow({});
    window.tabs.open(url, { isPrivate: false });
    window.focus();
    return window;
  };
  // Settings and a large mini window open over the browser window, on whichever screen it is.
  const shownMainBounds = () => {
    const window = mainWindow()?.window;
    return window && !window.isDestroyed() && window.isVisible() && !window.isMinimized() ? window.getBounds() : null;
  };
  const settingsWindow = new SettingsWindow({
    around: shownMainBounds,
    preload: preloadPath('page-preload'),
    session: daily,
    icon: appIcon,
    openTab: openMainTab,
  });
  const settingsParent = (contents: WebContents) =>
    settingsWindow.owns(contents) ? (settingsWindow.browserWindow ?? undefined) : undefined;
  const siteStorage = new SiteStorageManager(daily, storageOrigins, () => history.origins());
  observeStorageOrigins(daily, storageOrigins, registry.inRegularWindow);
  installSiteStorageHandlers({
    manager: siteStorage,
    parentOf: (contents) => (settingsWindow.owns(contents) ? settingsParent(contents) : ownerOf(contents)?.window),
  });
  let started = false;
  const liveFolderRefresher = new LiveFolderRefresher({
    store: liveFolders,
    fetch: appFetch,
    changed: pushState,
  });
  const persistentProfiles = new ProfileController(
    profileRegistry,
    selectedProfile.profile.id,
    selectedProfile.profile.name,
    () => {
      registry.each((window) => window.updateProfileName());
      broadcastView();
      pushState();
    },
    undefined,
    undefined,
    (id) => launchers?.removeProfile(id),
  );
  persistentProfiles.start();
  const privacyServices = createPrivacyServices({
    daily,
    settings,
    updateSettings: (patch) => updateSettings(patch),
    webRtcPolicy: () => proxy.webRtcPolicy(),
  });
  const extensions = new ExtensionManager(
    userData,
    daily,
    () => {
      pushState();
      broadcastExtensions(() => extensions.list());
      if (!extensions.changing) followProxyExtensions();
    },
    {
      automatic: () => settings.get().autoUpdateExtensions,
      removed: (id) => {
        privacyServices.forget(id);
        netRequest.forget(id);
        installEvents.forget(id);
        extensionMenus.forget(id);
        extensionBridge.forgetUserScripts(id);
      },
    },
  );
  const { extensionPopup, extensionBridge, watchExtensionWindow, watchMiniWindow, windowOfPage } = createExtensionHost({
    daily,
    extensions,
    windows,
    mainWindow,
    focusedFirst: registry.focusedFirst,
    openWindow: (options) => openWindow(options),
  });
  extensionBridge.attachPermissions(
    new ExtensionPermissionRequests({
      extensions,
      confirm: (request, contents) => {
        const window = mainWindow();
        return extensionPopup.stayOpen(contents, () =>
          confirmDialog.confirm(
            (contents && windowOfPage(contents)) ?? window?.window,
            request,
            contents ?? window?.tabs.activeContents() ?? undefined,
          ),
        );
      },
      changed: (id, manifest, removed) => extensionBridge.permissionsChanged(id, manifest, removed),
      reload: (id, added) => extensionBridge.reload(id, added, () => extensions.reload(id)),
    }),
  );
  const extensionAccess = new ExtensionAccessController({
    extensions,
    askMessage: (contents, options, look) => sitePrompts.askMessage(contents, options, look),
    contentsOf: (parent) => windows.find((window) => window.window === parent)?.tabs.activeContents() ?? null,
    pages: () =>
      webContents
        .getAllWebContents()
        .filter(
          (contents) =>
            !contents.isDestroyed() &&
            contents.session === daily &&
            /^https?:/.test(contents.getURL()) &&
            registry.inRegularWindow(contents),
        ),
    approveReload: (contents) => ownerOf(contents)?.tabs.approveExtensionReload(contents) ?? Promise.resolve(null),
  });
  const { quit, sessionSnapshot } = createQuit({
    registry,
    settings,
    store: stores.sessionStore,
    storageOrigins,
    icon: appIcon,
    unattended: bench !== null,
    confirmDialog: () => confirmDialog,
    regularSessions,
    updateSettings: (patch) => updateSettings(patch),
  });

  applyPageLanguage(sessions, getLocale());
  blockCookies(settings.get().blockThirdPartyCookies);
  const chooseField = createFieldPicker(() => autofillPicker, windowOf);
  const { sitePrompts, appLinks, addSpaceSession } = installSitePermissions({
    sessions,
    registry,
    settings,
    settingsWindow,
    permissionsFor,
    chooseField,
  });
  installFormFilling({
    registry,
    choose: chooseField,
    dataFor,
    privacyEnabled: privacyServices.enabled,
    certificates,
    settingsWindow,
    askMessage: sitePrompts.askMessage,
    isRegular: (browsing) => isRegularSession(sessions, browsing),
    regularPage,
    settingsParent,
  });

  const bookmarksChanged = () => {
    pushState();
    reloadPages(BOOKMARKS_URL);
  };
  const downloadManager = new DownloadManager({
    store: downloads,
    profileOf: (browsing) => profiles.profileOfSession(browsing) ?? null,
    daily,
    privateBrowsing,
    developer,
    directory: () => settings.get().downloadDirectory ?? app.getPath('downloads'),
    askBeforeDownload: () => settings.get().askBeforeDownload,
    parentOf: (contents) => windowOf(contents)?.window,
    ignore: (contents) => extensionBridge.isSilentAuth(contents),
    onStateChange: pushState,
    quarantine: quarantineFile,
    checkFile: (file) => threatLists.checkFile(file),
    chooseName: (entry) => extensionBridge.chooseDownloadName(entry),
  });
  const downloadsChanged = () => downloadManager.changed();
  const screenshots = new ScreenshotWatcher((file, size) => {
    downloads.add({
      id: randomUUID(),
      url: pathToFileURL(file).href,
      filename: path.basename(file),
      savePath: file,
      state: 'completed',
      receivedBytes: size,
      totalBytes: size,
      startedAt: Date.now(),
      screenshot: true,
    });
    downloadsChanged();
  });
  if (process.platform === 'darwin') screenshots.setEnabled(settings.get().screenshotsInDownloads);
  const { clearLibrary, clearData } = createDataClearing({
    knownLibraries: profiles.knownLibraries,
    closedTabStore,
    store: stores.sessionStore,
    downloads,
    storageOrigins,
    reloadPages,
    downloadsChanged,
    regularSessions,
  });
  const searchEngine = () => resolveSearchEngine(settings.get().searchEngine, settings.get().customSearchTemplate);
  connectExtensionServices({
    extensionBridge,
    daily,
    stores,
    downloadManager,
    privacyServices,
    mainWindow,
    clearLibrary,
    bookmarksChanged,
    readingListChanged,
    searchEngine,
  });
  extensionBridge.proxy.attach({
    store: extensionProxyStore,
    userControlled: () => proxy.userControlled(),
    apply: (config) => proxy.applyExtension(config).then(broadcastView),
    retryPages: () => registry.each((window) => window.tabs.retryAfterProxyChange()),
  });
  app.on('login', (event, _contents, { url }, info, callback) => {
    if (!info.isProxy) return;
    event.preventDefault();
    void extensionBridge.proxy
      .authenticate({ ...info, url })
      .then((credentials) => (credentials ? callback(credentials.username, credentials.password) : callback()));
  });
  function followProxyExtensions(): void {
    extensionBridge.proxy.releaseUnloaded();
    proxySwitch.expect(extensionBridge.proxy.possible);
    broadcastView();
  }
  onProxyLogin((info) => extensionBridge.proxy.authenticate({ ...info, url: 'browser' }));
  app.on('web-contents-created', (_event, contents) =>
    contents.on('did-fail-load', (_failed, _code, error) => extensionBridge.proxy.failed(error)),
  );
  const netRequest = new NetRequestRules(daily, path.join(userData, 'extension-net-rules.json'));
  extensionBridge.attachNetRequest(netRequest);
  const extensionMenus = new ExtensionMenus(path.join(userData, 'extension-menus.json'));
  extensionBridge.attachMenus(extensionMenus);
  const installEvents = new InstallEvents(daily, path.join(userData, 'extension-versions.json'), (id, details) =>
    extensionBridge.dispatchInstalled(id, details),
  );
  const { agentBridge, agentConnections } = installAgentConnections({
    userData,
    cipher: safeStorageCipher,
    settings,
    windows,
    eachWindow: registry.each,
    focusedFirst: registry.focusedFirst,
    updateSettings: (patch) => updateSettings(patch),
  });

  handleCertificateErrors(certificates, (browsing) => eachSession(sessions).includes(browsing));
  const adBlocker = new AdBlocker(
    [daily, privateBrowsing],
    path.join(userData, 'adblock-engine.bin'),
    (session, url) => siteProtections.isAllowed('adBlocking', url, session === privateBrowsing),
    (details) => threatGuard.blocked(details),
    (session, details) => {
      // Extensions get no request events of their own beside this listener, and a VPN renews its password on one.
      extensionBridge.proxy.requested();
      return netRequest.decide(session, details);
    },
    (session, details) => localPageVerdict(details, session !== privateBrowsing),
  );
  adBlocker.setEnabled(settings.get().adBlocking);
  const libraryActions = createLibraryActions({
    libraryForSpace,
    workspaces,
    reloadPages,
    bookmarksChanged,
    workspacesChanged,
  });
  const releaseNotices = createReleaseNotices({
    settings,
    log: stores.whatsNewLog,
    card: () => overlays.whatsNew,
    updater: () => updater,
    mainWindow,
  });
  const overlays = createWindowOverlays({
    windows,
    settings,
    activeSpace: () => registry.current()?.tabs.activeSpaceId ?? DEFAULT_SPACE_ID,
    importBookmarks: libraryActions.importBookmarks,
    importHistory: libraryActions.importHistory,
    onClosed: releaseNotices.cardClosed,
    onInstall: () => void updater.install(),
  });
  const { commandBar, confirmDialog, autofillPicker, importScreen } = overlays;
  setPageAccent(accentHex(settings.get().accentColor));
  nativeTheme.themeSource = settings.get().theme;
  let deviceId = DEFAULT_DEVICE_ID;

  const proxyExtension = () => {
    const { controller } = extensionBridge.proxy;
    return (controller && daily.extensions.getExtension(controller)?.name) || null;
  };
  const settingsView = () =>
    settingsViewOf({ settings, updater, threatLists, workspaces, privacyServices, proxy, proxyExtension });
  const broadcastView = () => broadcastSettings(settingsView);
  const updater = new Updater({
    load: app.isPackaged && !bench && !updatedByPackageManager() ? loadAutoUpdater : null,
    managed: app.isPackaged && !bench && updatedByPackageManager(),
    automatic: () => settings.get().autoUpdate,
    onChange: () => {
      broadcastView();
      pushState();
      releaseNotices.announceUpdate();
    },
    beforeInstall: () => quit.prepareUpdate(),
  });
  const refreshAppMenu = () => installAppMenu(appMenuHost);
  const updateSettings = createSettingsUpdater({
    settings,
    registry,
    threatLists,
    proxy,
    boosts,
    profileStores,
    sharedTabs,
    updater,
    extensions: bench ? null : extensions,
    screenshots,
    agentBridge,
    adBlocker,
    extensionBridge,
    privacyServices,
    folderSync: () => folderSync,
    blockCookies,
    refreshAppMenu,
    broadcast: broadcastView,
  });

  const sync = createBrowserSync({
    userData,
    cipher: safeStorageCipher,
    settings,
    history,
    workspaces,
    windows,
    focusedFirst: registry.focusedFirst,
    reloadPages,
    updateSettings,
    workspacesChanged,
  });
  const { phoneLink } = sync;
  folderSync = sync.folderSync;

  const exchangeRates = new ExchangeRates({
    endpoint: bench ? null : RATES_ENDPOINT,
    file: path.join(userData, 'exchange-rates.json'),
    send: browserFetch,
  });
  const relaunch = () =>
    quit.relaunch(() => {
      app.releaseSingleInstanceLock();
      app.relaunch({ args: profileArguments(process.argv.slice(1), persistentProfiles.id) });
    });
  const context: AppContext = {
    ...overlays,
    ...libraryActions,
    ...agentConnections,
    ...createWindowLifecycle({
      registry,
      sharedTabs,
      quit,
      store: stores.sessionStore,
      settingsWindow,
      developer,
      openWindow: (options) => openWindow(options),
      sessionSnapshot,
      forgetPrivateData: () => {
        siteProtections.clearPrivate();
        privatePermissions = new PermissionStore(null);
        privateZoom = new ZoomStore(null, () => settings.get().defaultZoom);
        privateReader = new ReaderStore(null);
        downloads.removePrivate();
        downloadsChanged();
        forgetSessionData(privateBrowsing);
      },
      onSaved: () => folderSync?.changed(),
      onFocus: () => {
        folderSync?.check();
        if (process.platform === 'win32') void refreshDefaultBrowser().then(broadcastView);
      },
    }),
    icon: appIcon,
    daily,
    privateBrowsing,
    developer,
    requestRules: stores.requestRules,
    settings,
    siteProtections,
    blockedRequests: adBlocker.blockedRequests,
    sitePrompts,
    library: libraryForSpace,
    spaceProfile: (space) => workspaces.profile(space),
    repoPrompt: stores.repoPrompt,
    defaultBrowserCard: async (action) => {
      // macOS confirms the change in its own dialog after this returns, so the card cannot wait for the answer.
      settings.update({ defaultBrowserPromptDismissed: true });
      if (action === 'make') await makeDefaultBrowser();
      await refreshDefaultBrowser();
      broadcastView();
    },
    archiveOffer: (action) => {
      const enabled = action === 'enable';
      updateSettings({
        autoArchiveOfferDismissed: true,
        ...(enabled && { autoArchiveHours: OFFERED_ARCHIVE_HOURS }),
      });
      if (enabled) for (const tabs of tabSets()) tabs.archiveInactive(Date.now(), OFFERED_ARCHIVE_HOURS);
    },
    windowAt: registry.windowAt,
    chatPreferences: stores.chatPreferences,
    downloads,
    favorites: stores.favorites,
    favoritesChanged: pushState,
    liveFolders,
    liveFolderRefresher,
    liveFoldersChanged: pushState,
    workspaces,
    spacesChanged: workspacesChanged,
    spaceSession: (id) => spaceSession(id),
    extensions,
    extensionPopup,
    extensionBridge,
    extensionAccess,
    certificates,
    httpsOnly,
    threatGuard,
    persistentProfiles,
    closedTabs: closedTabStore.tabs,
    onClosedTabsChange: () => closedTabStore.changed(),
    onInterfaceStuck: (window) => {
      void offerRestart(window).then((restart) => {
        if (restart) relaunch();
      });
    },
    clearClosedTabs: () => {
      closedTabStore.clearSince(0);
      stores.sessionStore.forgetCopies();
    },
    pageTheme: fs.readFileSync(rendererPath('tokens.css'), 'utf8'),
    permissionsFor,
    openMainTab,
    openAppLink: (contents, url, isPrivate) => {
      void appLinks.ask(contents, url, contents.getURL(), isPrivate).then((open) => {
        if (open) void shell.openExternal(url).catch(() => {});
      });
    },
    zoomFor: (isPrivate) => (isPrivate ? privateZoom : stores.zoom),
    readerFor: (isPrivate) => (isPrivate ? privateReader : stores.reader),
    searchEngine,
    exchangeRates,
    downloadActions: (window) => downloadManager.actions(() => window.tabs.openDownloads()),
    downloadsChanged,
    runDownloadsCommand: (command, params, contents) => downloadManager.runCommand(command, params, contents),
    updateSettings,
    deviceId: () => deviceId,
    openWindow: (options) => openWindow(options),
    openSettings: (pane) => settingsWindow.open(pane),
    installWebApp: (window) => appMenuHost.installWebApp(window),
  };

  const openWindow = (options: WindowOptions): YalqenWindow => {
    const window = new YalqenWindow(context, options);
    registry.add(window);
    // The Windows badge is an overlay on each taskbar button, so a new window needs its own.
    if (process.platform === 'win32') refreshAppBadge();
    if (!window.isPrivate && !window.webApp) sharedTabs.join(window.tabs);
    if (!window.isPrivate) watchExtensionWindow(window);
    return window;
  };

  const openWebApp = (id: string): boolean => {
    const webApp = stores.webAppStore.list().find((entry) => entry.id === id);
    if (!webApp) return false;
    const open = windows.find((window) => window.webApp?.id === id);
    (open ?? openWindow({ url: webApp.startUrl, webApp })).focus();
    // The launcher that asks is the active app at this moment, not Yalqen.
    app.focus({ steal: true });
    return true;
  };

  const servePages = createInternalPageServer({
    profiles,
    phoneLink,
    closedTabs: closedTabStore.tabs,
    downloads,
    downloadManager,
    settings,
    repoPrompt: stores.repoPrompt,
    exchangeRates,
    searchEngine,
    archiveOfferCount: () => archiveOfferCount(settings.get(), tabSets(), Date.now()),
  });
  servePages(daily, false);
  servePages(privateBrowsing, true);
  servePages(developer, true);
  const spaceSession = (id: string): Session | null => {
    const partition = workspaces.partition(id);
    if (!partition) return null;
    const existing = sessions.spaces.get(partition);
    if (existing) return existing;
    const browsing = openSpaceSession(sessions, partition);
    applyPageLanguage(sessions, getLocale());
    blockCookies(settings.get().blockThirdPartyCookies);
    addSpaceSession(browsing);
    downloadManager.watch(browsing, false);
    adBlocker.addSession(browsing);
    servePages(browsing, false);
    return browsing;
  };

  const appMenuHost: AppMenuHost = {
    ...createPageActions({
      daily,
      certificates,
      webApps,
      boosts,
      easels,
      libraryForSpace,
      readingListChanged,
    }),
    current: registry.current,
    openWindow,
    settings,
    updateSettings,
    updater,
    toggleBookmark: context.toggleBookmark,
    showWhatsNew: releaseNotices.showLatest,
    deviceId: () => deviceId,
    selectDevice: (id) => {
      deviceId = id;
    },
  };
  refreshAppMenu();

  registerWindowIpc(ipcMain, { windows });
  registerAgentPanelIpc(ipcMain, windows);
  registerWebStoreApi({
    daily,
    extensions,
    parentWindow: (contents) => windowOf(contents)?.window ?? null,
    confirm: (window, request, returnFocus) => confirmDialog.confirm(window, request, returnFocus),
  });
  registerExtensionsIpc({
    extensions,
    access: extensionAccess,
    parentWindow: (contents) => settingsParent(contents) ?? windowOf(contents)?.window,
    confirm: (window, request, returnFocus) => confirmDialog.confirm(window, request, returnFocus),
    openTab: (contents, url) => {
      const window = settingsWindow.owns(contents) ? (mainWindow() ?? openWindow({})) : windowOf(contents);
      window?.tabs.open(url, { isPrivate: false });
      if (settingsWindow.owns(contents)) window?.focus();
    },
  });
  registerSettingsIpc({
    ...createImportChoices({ ...libraryActions, importScreen, windowOf, settingsParent }),
    view: settingsView,
    checkProxy: () => proxy.check(),
    profiles: persistentProfiles,
    update: updateSettings,
    clearData,
    updater,
    phoneLink,
    relaunch,
    requestRules: stores.requestRules,
    permissionsFor: (contents) => dataFor(contents)?.permissions ?? null,
    siteIcons: (domains) => history.siteIcons(domains),
    onRequestRulesSaved: () => registry.each((window) => window.tabs.refreshRequestRules()),
    setSpaceTheme: (id, theme) => {
      if (workspaces.setTheme(id, theme)) workspacesChanged();
    },
    spaceAction: async (action, id, value) => {
      const result = await runSpaceAction(workspaces, action, id, value);
      if (result !== null) workspacesChanged();
      return result;
    },
  });

  const stopBackgroundWork = [
    startMemorySaver({ tabSets, afterMinutes: () => settings.get().discardAfterMinutes }),
    ...(process.platform === 'linux'
      ? [relayMemoryPressure(() => windows.find((window) => !window.uiContents.isDestroyed())?.uiContents)]
      : []),
    liveFolderRefresher.start(),
    startAutoArchive({ tabSets, afterHours: () => settings.get().autoArchiveHours }),
  ];

  app.on('before-quit', (event) => quit.beforeQuit(event));
  app.on('will-quit', () => {
    phoneLink.stop();
    folderSync?.flush();
    folderSync?.stop();
    persistentProfiles.stop();
    for (const stop of stopBackgroundWork) stop();
    void agentBridge.stop();
    updater.stop();
    downloadManager.destroy();
    screenshots.setEnabled(false);
    adBlocker.destroy();
    threatLists.stop();
    for (const overlay of Object.values(overlays)) overlay.destroy();
    extensionPopup.close();
    extensions.stopUpdates();
    extensions.saveNow();
    netRequest.saveNow();
    extensionMenus.saveNow();
    saveStores(stores);
  });
  app.on('activate', () => {
    if (started && windows.length === 0 && !quit.isQuitting) openWindow({});
  });
  app.on('second-instance', (_event, argv, workingDirectory) => {
    if (!started || quit.isQuitting) return;
    const webApp = launchedWebApp(argv);
    if (webApp && openWebApp(webApp)) return;
    const current = registry.current();
    const another = !current || externalUrls.asksForWindow(argv, workingDirectory);
    (another ? openWindow({ from: current ?? undefined }) : current).focus();
  });

  const prewarmCommandBar = () => {
    const warm = () => {
      bench?.mark('command-bar-prewarm');
      commandBar.prewarm();
    };
    registry.current()?.tabs.activeContents()?.once('did-stop-loading', warm);
    setTimeout(warm, COMMAND_BAR_PREWARM_MS);
  };

  const openInitialWindows = () => {
    started = true;
    if (!bench) threatLists.start();
    const newProfile = stores.sessionStore.isFirstLaunch();
    const saved = stores.sessionStore.load();
    const { webAppStore } = stores;
    const launched = externalUrls.takeWebApps().filter((id) => webAppStore.list().some((webApp) => webApp.id === id));
    openStartupWindows(context, {
      saved,
      mainWindow,
      shownMainBounds,
      externalUrls,
      webAppStore,
      webAppFollows: launched.length > 0,
      watchMiniWindow,
    });
    launched.forEach(openWebApp);
    const damaged = takeDamagedFiles();
    const window = mainWindow() ?? registry.current();
    if (bench) return;
    if (window) {
      reportDamagedFiles(window.window, damaged);
      if (newProfile && selectedProfile.profile.id === 'default') {
        const browsers = importableBrowsers();
        if (browsers.length > 0) void importScreen.open(window.window, browsers, window.tabs.activeContents());
      }
    }
    if (newProfile) stores.whatsNewLog.markSeen(app.getVersion());
    else setTimeout(() => void releaseNotices.announceRelease(), WHATS_NEW_DELAY_MS);
  };

  void extensions.loadAll().then(() => {
    bench?.mark('extensions-loaded');
    followProxyExtensions();
    if (!bench) extensions.scheduleUpdates();
    openInitialWindows();
    folderSync?.start();
    if (!bench) void phoneLink.start();
    void agentBridge.sync();
    prewarmCommandBar();
    if (!bench) return;
    void runBench(
      bench,
      {
        window: registry.current,
        adBlockerReady: () => adBlocker.whenReady(),
        commandBarPainted: () => commandBar.painted(),
        closeCommandBar: (window) => commandBar.close(window.window),
      },
      benchPlanFromEnv(process.env),
    );
  });
}

app.setAboutPanelOptions({
  applicationName: 'Yalqen',
  applicationVersion: app.getVersion(),
  version: t('main.aboutVersion', { electron: process.versions.electron }),
  iconPath: appIcon,
});

if (!primary) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    bench?.mark('app-ready');
    if (!app.isPackaged) app.dock?.setIcon(appIcon);
    if (launchSettings.blockedPermissionRequests.includes('drm')) removeWidevine();
    else await widevineReady();
    startBrowser();
  });
}
app.on('window-all-closed', () => app.quit());
