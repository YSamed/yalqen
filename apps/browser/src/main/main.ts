import './app/compile-cache.js';
import { startupPages } from '../shared/startup-pages.js';
import { bench } from './bench/bench.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  app,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  powerMonitor,
  session,
  shell,
  webContents,
  type Session,
  type WebContents,
} from 'electron';
import { ExtensionAccessController } from './extensions/extension-access-controller.js';
import {
  BOOKMARKS_URL,
  HISTORY_URL,
  NEW_TAB_URL,
  type ClearDataRequest,
  type ConfirmRequest,
  type SettingsView,
} from '../shared/types.js';
import { type AgentBridgeView } from '../shared/agent.js';
import { AdBlocker } from './privacy/adblock.js';
import { SiteProtections } from './privacy/site-protections.js';
import { LocalThreatLists } from './privacy/threat-lists.js';
import { ThreatGuard } from './privacy/threat-guard.js';
import { registerAgentBridgeIpc } from './agent-bridge/agent-ipc.js';
import { AgentBridge, mcpUrl, setupSnippet } from './agent-bridge/bridge.js';
import type { BridgeHost } from './agent-bridge/tools.js';
import type { AgentProject } from './agent-bridge/agent-project.js';
import {
  DEFAULT_TARGETS,
  connectionStates,
  repairConnections,
  type McpEndpoint,
} from './agent-bridge/agent-connections.js';
import { ActionRunner } from './agent-bridge/action-runner.js';
import { generateToken, tokenMatches } from './agent-bridge/auth.js';
import { createElectronHost } from './agent-bridge/electron-host.js';
import { isInScope } from './agent-bridge/tab-scope.js';
import { parseOtlpTraces } from './agent-bridge/tracing.js';
import { AgentTokenStore } from './agent-bridge/token-store.js';
import { benchPlanFromEnv, prepareBenchApp, runBench } from './bench/bench-driver.js';
import { BookmarkStore, bookmarkImportMenu, runBookmarksCommand } from './library/bookmarks.js';
import {
  arcSidebarSources,
  chromiumProfiles,
  firefoxProfiles,
  historyImportMenu,
  importableBrowsers,
  importBrowser,
  importBookmarkFile,
  importChromiumHistory,
  importFirefoxHistory,
  isFirefoxPlaces,
} from './library/browser-import.js';
import { importBookmarksWithDialog, importHistoryWithDialog } from './window/import-dialogs.js';
import { ConfirmDialog } from './window/confirm-dialog.js';
import { AutofillPicker } from './window/autofill-picker.js';
import { ImportScreen } from './window/import-screen.js';
import { WhatsNewCard } from './window/whats-new-card.js';
import { WhatsNewLog } from './app/whats-new-log.js';
import { WHATS_NEW, releaseToAnnounce } from '../shared/whats-new.js';
import { registerWindowIpc } from './window/window-ipc.js';
import { registerAgentPanelIpc } from './window/agent-panel-ipc.js';
import { setPageAccent } from './pages/responses.js';
import { accentHex } from '../shared/accent.js';
import { CertificateExceptions, handleCertificateErrors } from './privacy/certificates.js';
import { clearSince } from './library/clear-data.js';
import { CommandBar } from './address-bar/command-bar.js';
import { DEFAULT_DEVICE_ID } from './devtools/devices.js';
import { DownloadManager } from './library/download-manager.js';
import { DownloadStore } from './library/downloads.js';
import { ScreenshotWatcher } from './library/screenshot-watcher.js';
import { ExtensionBridge } from './extensions/extension-bridge.js';
import { WINDOW_ID_NONE } from '../shared/extension-bridge.js';
import { ExtensionPopup } from './extensions/extension-popup.js';
import { NetRequestRules } from './extensions/net-request.js';
import { InstallEvents } from './extensions/install-events.js';
import { ExtensionPopupWindows } from './extensions/extension-windows.js';
import { ExtensionManager } from './extensions/extensions.js';
import { registerExtensionsIpc } from './extensions/extensions-ipc.js';
import { registerWebStoreApi } from './extensions/web-store-api.js';
import { serveInterface } from './pages/interface-pages.js';
import { clearLocalPages, localPageGate, localPageVerdict, initializeLocalPages } from './pages/local-pages.js';
import { loadInternalPages, registerInternalScheme, serveInternalPages } from './pages/internal-pages.js';
import { PhoneLink } from './library/phone-link.js';
import { HistoryStore, isWebUrl } from './library/history.js';
import { RepoPrompt } from './app/repo-prompt.js';
import { HttpsOnly, hostResolverOptions } from './privacy/https-only.js';
import { ProxyControl, ProxySwitch, webRtcPolicy } from './privacy/proxy.js';
import { activeProxyServer } from '../shared/proxy.js';
import { isolateLocalPages } from './privacy/local-files.js';
import { chromeUserAgent } from './app/page-preferences.js';
import { FindBar } from './window/find-bar.js';
import { ExternalUrlInbox } from './app/external-urls.js';
import { miniWindowUrl } from './app/launch.js';
import { installAppBadge } from './app/app-badge.js';
import { removeWidevine, widevineReady } from './app/widevine.js';
import { startAutoArchive } from './tabs/auto-archive.js';
import { startMemorySaver } from './tabs/memory-saver.js';
import { relayMemoryPressure } from './app/memory-pressure-relay.js';
import { LAZY_SAVE_DELAY_MS, takeDamagedFiles } from './storage/json-file.js';
import { startCrashLog } from './app/crash-log.js';
import { installAppMenu, type AppMenuHost } from './app/app-menu.js';
import { getLocale, pickLocale, setLocale, t } from '../shared/i18n.js';
import { quarantineFile } from './platform.js';
import { installPasswordHandlers, safeStorageCipher } from './privacy/password-handlers.js';
import { PasswordStore } from './privacy/passwords.js';
import { AutofillStore } from './privacy/autofill.js';
import { installAutofillHandlers } from './privacy/autofill-handlers.js';
import {
  PRIVACY_SERVICES,
  levelOfControl,
  privacyServiceValue,
  type PrivacyOverrides,
  type PrivacyService,
} from '../shared/privacy-services.js';
import { installOneTimeCodeHandlers } from './privacy/one-time-code-handlers.js';
import { StorageOrigins, SiteStorageManager } from './privacy/site-storage.js';
import { installSiteStorageHandlers, observeStorageOrigins } from './privacy/site-storage-handlers.js';
import { ReadingListStore, saveReadingPage } from './library/reading-list.js';
import { installReadingListHandlers, broadcastReadingList } from './library/reading-list-handlers.js';
import { WorkspaceStore } from './library/workspaces.js';
import { FavoriteStore } from './library/favorites.js';
import { LiveFolderRefresher, LiveFolderStore } from './library/live-folders.js';
import { installWorkspaceHandlers } from './library/workspace-handlers.js';
import { spaceForUrl } from '../shared/space-rules.js';
import { DEFAULT_SPACE_ID, WorkspaceChannel, WORKSPACES_URL } from '../shared/workspaces.js';
import { WebAppStore } from './library/web-apps.js';
import { BoostStore, boostOrigin, darkApplies, migrateDarkOptOuts } from './library/boosts.js';
import { installBoosts } from './library/boost-handlers.js';
import { EaselStore } from './library/easels.js';
import { installEasels } from './library/easel-handlers.js';
import { captureClip, pickedSelector } from './tabs/tab-picker.js';
import { WebAppController } from './app/web-app-controller.js';
import { webAppContains } from '../shared/web-apps.js';
import { installDisplayMediaHandler } from './privacy/display-media.js';
import { AppLinks, confirmAppLink, promptAppLink } from './privacy/app-links.js';
import { SitePrompts } from './window/site-prompts.js';
import { enablePasskeys, pickAccountWithDialog, watchAccountChoices } from './privacy/passkeys.js';
import { installSystemPasskeys } from './privacy/system-passkeys.js';
import { installPermissionHandlers } from './privacy/permission-handlers.js';
import { PermissionStore } from './privacy/permissions.js';
import { RequestRuleStore } from './devtools/request-rules.js';
import { SessionStore, pinnedOnly, type SavedSession } from './tabs/persistence.js';
import { ClosedTabStore } from './tabs/closed-tabs.js';
import { SEARCH_ENGINES, buildSearchUrl, isValidSearchTemplate, resolveSearchEngine } from './address-bar/search.js';
import { SETTINGS_FILE_FORMAT, SettingsStore, parseSettingsFile, withoutLocalKeys } from './app/settings.js';
import { FolderSync, pinsOf, pinsWindow, samePins } from './library/folder-sync.js';
import { ProfileRegistry, profileArguments, initializeProfile } from './app/profiles.js';
import { ProfileController } from './app/profile-controller.js';
import {
  broadcastAgentBridge,
  broadcastExtensions,
  broadcastPasswords,
  broadcastAutofill,
  broadcastSettings,
  isSettingsFrame,
  settingsSpace,
} from './app/settings-page.js';
import { partitionDataProfile, ProfileStores, type ProfileData } from './privacy/profile-stores.js';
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
import { isDefaultBrowser, makeDefaultBrowser, refreshDefaultBrowser } from './app/default-browser.js';
import { EMPTY_HISTORY_INDEX, suggest } from './address-bar/suggestions.js';
import { ExchangeRates, RATES_ENDPOINT, answerFor, conversionOf } from './address-bar/answers.js';
import { appIconPath, preloadPath, rendererPath } from './app/paths.js';
import { Updater, loadAutoUpdater, updatedByPackageManager } from './app/updater.js';
import { QuitController } from './app/quit.js';
import { ChatPreferenceStore } from './agent-bridge/chat-preferences.js';
import { YalqenWindow, type AppContext, type WindowOptions } from './window/window.js';
import { SharedTabs } from './tabs/shared-tabs.js';
import { createPageView, type TabManager } from './tabs/tabs.js';
import { createOverlayView } from './window/overlay-view.js';
import { openMiniWindow } from './window/mini-window.js';
import { SettingsWindow } from './window/settings-window.js';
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
proxySwitch.set(activeProxyServer(launchSettings.proxy));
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
    onStatus: () => broadcastSettings(settingsView()),
  });
  proxy.addSession(app);
  proxy.addSession(session.defaultSession);
  app.on('session-created', (created) => proxy.addSession(created));
  app.on('web-contents-created', (_event, contents) => proxy.addContents(contents));
  serveInterface(session.defaultSession, path.dirname(rendererPath('index.html')));
  installAppBadge();
  const sessions = openBrowsingSessions();
  const { daily, privateBrowsing, developer } = sessions;
  const threatLists = new LocalThreatLists(
    userData,
    () => settings.get().threatProtection,
    () => broadcastSettings(settingsView()),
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
  const cookiesAllowed = (url: string, isPrivate: boolean) =>
    siteProtections.isAllowed('blockThirdPartyCookies', url, isPrivate);
  const { interfaceLanguage } = settings.get();
  if (interfaceLanguage !== 'system') setLocale(interfaceLanguage);
  const history = new HistoryStore(userData, () => settings.get().historyMonths);
  const repoPrompt = new RepoPrompt(userData);
  const chatPreferences = new ChatPreferenceStore(userData);
  const downloads = new DownloadStore(userData);
  const bookmarks = new BookmarkStore(userData);
  const readingList = new ReadingListStore(userData);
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
  const favorites = new FavoriteStore(userData);
  const liveFolders = new LiveFolderStore(userData);
  const webAppStore = new WebAppStore(userData);
  const webApps = new WebAppController({
    store: webAppStore,
    askMessage: (contents, options, look) => sitePrompts.askMessage(contents, options, look),
    open: (webApp) => {
      openWindow({ url: webApp.startUrl, webApp });
    },
  });
  const store = new SessionStore(userData);
  const defaultZoom = () => settings.get().defaultZoom;
  const zoom = new ZoomStore(userData, defaultZoom);
  const permissions = new PermissionStore(userData);
  const passwords = new PasswordStore(userData, safeStorageCipher);
  const autofill = new AutofillStore(userData, safeStorageCipher);
  const requestRules = new RequestRuleStore(userData);
  const certificates = new CertificateExceptions();
  const httpsOnly = new HttpsOnly(() => settings.get().httpsOnly);
  app.configureHostResolver(hostResolverOptions(settings.get().secureDns));
  bench?.mark('stores-loaded');
  const closedTabStore = new ClosedTabStore(userData);
  const closedTabs = closedTabStore.tabs;
  let privatePermissions = new PermissionStore(null);
  let privateZoom = new ZoomStore(null, defaultZoom);
  const profileStores = new ProfileStores(
    userData,
    safeStorageCipher,
    { passwords, autofill, permissions, history, bookmarks, readingList },
    () => settings.get().historyMonths,
  );
  // undefined means the session or settings scope belongs to no known profile, so it gets no data at all.
  const dataProfileOf = (contents: WebContents): string | null | undefined => {
    const space = settingsSpace(contents);
    if (space !== null)
      return space === DEFAULT_SPACE_ID || workspaces.spaces().some(({ id }) => id === space)
        ? workspaces.profile(space)
        : undefined;
    return sessionDataProfile(contents.session);
  };
  const sessionDataProfile = (browsing: Session): string | null | undefined => {
    if (browsing === sessions.daily) return null;
    const partition = [...sessions.spaces].find(([, candidate]) => candidate === browsing)?.[0];
    return partition === undefined ? undefined : (partitionDataProfile(partition) ?? undefined);
  };
  const dataFor = (contents: WebContents) => {
    const profile = dataProfileOf(contents);
    return profile === undefined ? null : profileStores.get(profile);
  };
  // Private and developer sessions belong to no profile; they read the shared pool, as before profiles had their own.
  const libraryFor = (browsing: Session | null): ProfileData =>
    profileStores.get((browsing && sessionDataProfile(browsing)) ?? null) ?? profileStores.shared;
  const libraryForSpace = (space: string): ProfileData =>
    profileStores.get(workspaces.profile(space)) ?? profileStores.shared;
  const knownLibraries = (): ProfileData[] => [
    profileStores.shared,
    ...workspaces.storedPartitions().flatMap((partition) => {
      const profile = partitionDataProfile(partition);
      return (profile && profileStores.get(profile)) || [];
    }),
  ];
  const permissionsFor = (browsing: Session | null, isPrivate: boolean) => {
    if (isPrivate) return privatePermissions;
    const profile = browsing ? sessionDataProfile(browsing) : undefined;
    return profile === undefined ? null : (profileStores.get(profile)?.permissions ?? null);
  };

  const windows: YalqenWindow[] = [];
  const sharedTabs = new SharedTabs<TabManager>(
    () => windows.filter((window) => !window.isPrivate && !window.webApp).map((window) => window.tabs),
    () => settings.get().sameTabsEveryWindow && !quit.isQuitting,
  );
  let folderSync: FolderSync | null = null;
  const readingListChanged = () => {
    broadcastReadingList(webContents.getAllWebContents());
    extensionBridge.readingListChanged();
  };
  installReadingListHandlers({
    store: (contents) => libraryFor(contents.session).readingList,
    owned: (contents) => windows.some((window) => window.tabs.hasContents(contents)),
    writable: (contents) =>
      isRegularSession(sessions, contents.session) &&
      windows.some((window) => !window.isPrivate && !window.isDeveloper && window.tabs.hasContents(contents)),
    changed: readingListChanged,
  });
  const regularPage = (contents: WebContents) =>
    isRegularSession(sessions, contents.session) &&
    windows.some((window) => !window.isPrivate && !window.isDeveloper && window.tabs.hasContents(contents));
  const owned = (contents: WebContents) => windows.some((window) => window.tabs.hasContents(contents));
  const boostStore = new BoostStore(userData);
  migrateDarkOptOuts(boostStore, settings);
  const boosts = installBoosts({
    store: boostStore,
    owned,
    writable: regularPage,
    styled: regularPage,
    darkSite: (url) => darkApplies(settings.get(), url),
  });
  const easels = installEasels({
    store: new EaselStore(userData),
    owned,
    writable: regularPage,
    defaultName: () => t('easels.defaultName'),
  });
  const storageOrigins = new StorageOrigins(userData);
  const runSpaceAction = async (action: unknown, id: unknown, value: unknown): Promise<string | null> => {
    if (action === 'create') {
      const names = new Set(workspaces.spaces().map(({ name }) => name));
      let number = 1;
      while (names.has(t('spaces.newName', { number }))) number++;
      return workspaces.create(t('spaces.newName', { number }));
    }
    if (typeof id !== 'string') return null;
    if (action === 'rename') return workspaces.rename(id, value) ? id : null;
    if (action === 'share')
      return (value === null || typeof value === 'string') && workspaces.setProfile(id, value) ? id : null;
    if (action !== 'remove') return null;
    const space = workspaces.spaces().find((entry) => entry.id === id);
    if (!space) return null;
    const { response } = await dialog.showMessageBox({
      type: 'question',
      message: t('spaces.deleteConfirm', { name: space.name }),
      detail: t('spaces.deleteDetail'),
      buttons: [t('spaces.cancel'), t('spaces.delete')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    return response === 1 && workspaces.remove(id) ? id : null;
  };
  const workspacesChanged = () => {
    for (const contents of webContents.getAllWebContents())
      if (!contents.isDestroyed() && contents.getURL().startsWith(WORKSPACES_URL))
        contents.send(WorkspaceChannel.changed);
    for (const window of windows) window.spacesChanged();
    broadcastSettings(settingsView());
    folderSync?.changed();
  };
  installWorkspaceHandlers({
    store: workspaces,
    owned: (contents) => windows.some((window) => window.tabs.hasContents(contents)),
    writable: (contents) =>
      isRegularSession(sessions, contents.session) &&
      windows.some((window) => !window.isPrivate && !window.isDeveloper && window.tabs.hasContents(contents)),
    snapshot: (contents) => {
      const tabs = windows.find((window) => window.tabs.hasContents(contents))?.tabs;
      return tabs?.toSavedWindow(tabs.activeSpaceId) ?? null;
    },
    open: (saved) => {
      openWindow({ saved });
    },
    changed: workspacesChanged,
  });
  const settingsWindow = new SettingsWindow({
    preload: preloadPath('page-preload'),
    session: daily,
    icon: appIcon,
    openTab: (url) => {
      const window = mainWindow() ?? openWindow({});
      window.tabs.open(url, { isPrivate: false });
      window.focus();
    },
  });
  const siteStorage = new SiteStorageManager(daily, storageOrigins, () => history.origins());
  observeStorageOrigins(daily, storageOrigins, (contents) =>
    windows.some((window) => !window.isPrivate && !window.isDeveloper && window.tabs.hasContents(contents)),
  );
  installSiteStorageHandlers({
    manager: siteStorage,
    parentOf: (contents) =>
      settingsWindow.owns(contents)
        ? (settingsWindow.browserWindow ?? undefined)
        : windows.find((window) => window.tabs.hasContents(contents))?.window,
  });
  let current: YalqenWindow | null = null;
  let started = false;
  const eachWindow = (run: (window: YalqenWindow) => void) => {
    for (const window of [...windows]) run(window);
  };
  const pushState = () => eachWindow((window) => window.pushState());
  const liveFolderRefresher = new LiveFolderRefresher({
    store: liveFolders,
    fetch: (url, init) => net.fetch(url, init),
    changed: pushState,
  });
  const persistentProfiles = new ProfileController(
    profileRegistry,
    selectedProfile.profile.id,
    selectedProfile.profile.name,
    () => {
      eachWindow((window) => window.updateProfileName());
      broadcastSettings(settingsView());
      pushState();
    },
  );
  persistentProfiles.start();
  const extensions = new ExtensionManager(
    userData,
    daily,
    () => {
      pushState();
      broadcastExtensions(extensions.list());
    },
    {
      automatic: () => settings.get().autoUpdateExtensions,
      removed: (id) => {
        forgetPrivacyOverrides(id);
        netRequest.forget(id);
        installEvents.forget(id);
        extensionBridge.forgetUserScripts(id);
      },
    },
  );
  const extensionPopup = new ExtensionPopup();
  const mainWindow = () =>
    focusedFirst().find((window) => !window.isPrivate && !window.isDeveloper && window.webApp === null) ?? null;
  const tabsWindowOf = (contents: Electron.WebContents) => windows.find((window) => window.tabs.hasContents(contents));
  const extensionWindows = () => focusedFirst().filter((window) => !window.isPrivate && !window.window.isDestroyed());
  const extensionWindowById = (id: number | null) =>
    id === null ? mainWindow() : extensionWindows().find((window) => window.window.id === id);
  const extensionPopupWindows = new ExtensionPopupWindows(daily, {
    created: (state) => extensionBridge.windowCreated(state),
    removed: (id) => extensionBridge.windowRemoved(id),
  });
  const extensionBridge = new ExtensionBridge(
    daily,
    {
      open: (url, active) => {
        const window = mainWindow() ?? openWindow({});
        if (active) window.focus();
        return window.tabs.openContents(url, active);
      },
      close: (contents) => tabsWindowOf(contents)?.tabs.closeContents(contents) ?? false,
      isTab: (contents) => tabsWindowOf(contents) !== undefined,
      windowId: (contents) =>
        (tabsWindowOf(contents) ?? windows.find((window) => window.ownsExtensionSidePanel(contents)))?.window.id ??
        extensionPopup.windowId(contents) ??
        extensionPopupWindows.windowId(contents) ??
        WINDOW_ID_NONE,
      isActive: (contents) => tabsWindowOf(contents)?.tabs.isActiveContents(contents) ?? false,
      tabControl: (contents) => tabsWindowOf(contents)?.tabs.extensionControl(contents) ?? null,
      groupControl: (windowId) => extensionWindowById(windowId)?.tabs.extensionGroups() ?? null,
      viewType: (contents) =>
        tabsWindowOf(contents) || extensionPopupWindows.windowId(contents) !== undefined
          ? 'TAB'
          : windows.some((window) => window.ownsExtensionSidePanel(contents))
            ? 'SIDE_PANEL'
            : extensionPopup.windowId(contents) !== undefined
              ? 'POPUP'
              : null,
      windows: () => [
        ...extensionWindows().map((window) => ({ id: window.window.id, focused: window.window.isFocused() })),
        ...extensionPopupWindows.states(),
      ],
      openPopupWindow: (url, options) => extensionPopupWindows.create(url, options),
      focusWindow: (id) => {
        if (extensionPopupWindows.focus(id)) return true;
        const window = extensionWindowById(id);
        window?.focus();
        return window !== undefined;
      },
      removeWindow: (id) => extensionPopupWindows.remove(id),
      openAction: (extensionId, contents) =>
        ((contents && tabsWindowOf(contents)) ?? mainWindow())?.openExtensionAction(extensionId),
      openActionPopup: (windowId, popupUrl) => {
        const window = extensionWindowById(windowId);
        if (!window) return 'no-window';
        const url = popupUrl(window.tabs.activeContents());
        if (!url) return 'no-popup';
        window.openExtensionActionPopup(url);
        return 'opened';
      },
      openSidePanel: (extensionId, url, windowId) =>
        extensionWindowById(windowId)?.openExtensionSidePanel(extensionId, url) ?? null,
      closeSidePanel: (extensionId, windowId) => {
        for (const window of windowId === null ? windows : [extensionWindowById(windowId)])
          window?.closeExtensionSidePanel(extensionId);
      },
      sidePanelOpen: (extensionId, windowId) => extensionWindowById(windowId)?.sidePanelExtension === extensionId,
      refreshSidePanel: (windowId) => extensionWindowById(windowId)?.syncExtensionSidePanel(),
    },
    preloadPath('extension-apis'),
  );
  const watchExtensionWindow = (window: YalqenWindow) => {
    const { id } = window.window;
    extensionBridge.windowCreated({ id, focused: window.window.isFocused() });
    window.window.on('focus', () => extensionBridge.windowFocusChanged(id));
    window.window.on('blur', () =>
      setImmediate(() => {
        if (!extensionWindows().some((other) => other.window.isFocused()))
          extensionBridge.windowFocusChanged(WINDOW_ID_NONE);
      }),
    );
    window.window.once('closed', () => extensionBridge.windowRemoved(id));
  };
  const reloadPages = (prefix: string) => eachWindow((window) => window.tabs.reloadPages(prefix));
  const windowOf = (contents: Electron.WebContents) =>
    windows.find((window) => window.tabs.hasContents(contents)) ?? current;
  const settingsParent = (contents: Electron.WebContents) =>
    settingsWindow.owns(contents) ? (settingsWindow.browserWindow ?? undefined) : undefined;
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
            windows.some((window) => !window.isPrivate && !window.isDeveloper && window.tabs.hasContents(contents)),
        ),
    approveReload: (contents) =>
      windows.find((window) => window.tabs.hasContents(contents))?.tabs.approveExtensionReload(contents) ??
      Promise.resolve(null),
  });
  const windowsToSave = () =>
    windows
      .filter((window) => !window.isPrivate)
      .map((window) => ({ ...window.tabs.toSavedWindow(), ...(window.webApp && { webAppId: window.webApp.id }) }));
  const sessionSnapshot = (): SavedSession => {
    const saved = windowsToSave();
    return {
      version: 2,
      windows:
        settings.get().startupBehavior === 'restore'
          ? saved
          : saved.map(pinnedOnly).filter((window) => window.tabs.length > 0),
    };
  };
  let systemShutdown = false;
  if (process.platform === 'darwin') {
    powerMonitor.on('shutdown', () => {
      systemShutdown = true;
    });
  }
  const bringToFront = (window: YalqenWindow): void => {
    app.focus({ steal: true });
    if (window.window.isMinimized()) window.window.restore();
    window.focus();
  };
  const confirmQuit = async (): Promise<boolean> => {
    const window = current ?? windows.at(-1);
    // Only macOS has a Quit command; elsewhere a quit request comes from a signal.
    if (process.platform !== 'darwin' || systemShutdown || bench || !window || !settings.get().confirmQuit) return true;
    bringToFront(window);
    const answer = await confirmDialog.ask(
      window.window,
      {
        icon: 'close',
        image: nativeImage.createFromPath(appIcon).resize({ width: 128 }).toDataURL(),
        title: t('quit.title'),
        message: t('quit.message'),
        items: [],
        confirmLabel: t('quit.confirm'),
        cancelLabel: t('quit.cancel'),
        alwaysLabel: t('quit.always'),
        danger: true,
      },
      window.tabs.activeContents() ?? undefined,
    );
    if (answer === 'always') updateSettings({ confirmQuit: false });
    return answer !== false;
  };
  // Nobody can answer during a system shutdown or a bench run, so the quit goes ahead.
  const confirmWhileQuitting = (request: ConfirmRequest): Promise<boolean> => {
    if (systemShutdown || bench) return Promise.resolve(true);
    const window = current ?? windows.at(-1);
    if (window) bringToFront(window);
    return confirmDialog.confirm(window?.window, request, window?.tabs.activeContents() ?? undefined);
  };
  const quit = new QuitController({
    windows,
    confirmQuit,
    confirmUnresponsive: (title) =>
      confirmWhileQuitting({
        icon: 'close',
        title: t('quit.unresponsiveTitle'),
        message: t('quit.unresponsiveMessage'),
        items: [title],
        confirmLabel: t('quit.anyway'),
        cancelLabel: t('quit.cancel'),
        danger: true,
      }),
    confirmRetry: () =>
      confirmWhileQuitting({
        icon: 'close',
        title: t('quit.changedTitle'),
        message: t('quit.changedMessage'),
        items: [],
        confirmLabel: t('quit.retry'),
        cancelLabel: t('quit.cancel'),
      }),
    beforeClose: async () => {
      if (!settings.get().clearOnExit) return;
      storageOrigins.clear();
      clearLocalPages();
      await Promise.allSettled(
        regularSessions().flatMap((browsing) => [browsing.clearStorageData(), browsing.clearCache()]),
      );
    },
    saveSession: (resume) =>
      store.saveNow(resume ? { version: 2, windows: windowsToSave(), resume: true } : sessionSnapshot()),
    quit: () => app.quit(),
  });

  applyPageLanguage(sessions, getLocale());
  applyCookieBlocking(sessions, settings.get().blockThirdPartyCookies, cookiesAllowed);
  const sitePrompts = new SitePrompts({
    preload: preloadPath('prompt-preload'),
    page: rendererPath('prompt.html'),
    windowFor: (contents) => {
      const owner = windows.find((window) => window.tabs.hasContents(contents));
      if (!owner || owner.window.isDestroyed()) return null;
      return {
        window: owner.window,
        active: owner.tabs.activeContents() === contents && owner.window.isVisible(),
        pageArea: owner.pageBounds,
        favicon: owner.tabs.snapshotFor()?.faviconUrl ?? null,
        tint: owner.menuTint(),
      };
    },
    changed: (contents) => windows.find((window) => window.tabs.hasContents(contents))?.pushState(),
    openSettings: () => settingsWindow.open('sites'),
  });
  const appLinks = new AppLinks({
    storeFor: permissionsFor,
    confirm: promptAppLink(
      sitePrompts,
      confirmAppLink((contents) => windowOf(contents)?.window),
    ),
  });
  // Touch ID passkeys are turned on once at startup, when the setting is on and the release is signed for them.
  enablePasskeys(settings.get().touchIdPasskeys);
  const pickAccount = pickAccountWithDialog((contents) => windowOf(contents)?.window, sitePrompts.askMessage);
  // With the browser passkey entitlement, pages get the macOS passkey sheet (iCloud Keychain, password managers, phones,
  // security keys), and passkey autofill in the same card as saved passwords.
  const routeSystemPasskeys = installSystemPasskeys({
    windowFor: (contents) => windowOf(contents)?.window,
    chooseAccount: (contents, anchor, title, items) => {
      const window = windowOf(contents)?.window;
      return window
        ? autofillPicker.choose({ window, contents, anchor: pickerAnchor(contents, anchor), title, items })
        : Promise.resolve(null);
    },
  });
  for (const browsing of eachSession(sessions)) {
    watchAccountChoices(browsing, pickAccount);
    routeSystemPasskeys?.(browsing);
  }
  const addPermissionHandlers = installPermissionHandlers({
    sessions: [
      [daily, false],
      [privateBrowsing, true],
      [developer, true],
    ],
    storeFor: permissionsFor,
    parentOf: (contents) => windowOf(contents)?.window,
    blockedRequests: () => settings.get().blockedPermissionRequests,
    appLinks,
    prompt: (contents, request) => sitePrompts.ask(contents, request),
  });
  const addDisplayMediaHandler = installDisplayMediaHandler({
    sessions: [daily, privateBrowsing, developer],
    parentOf: (contents) => windowOf(contents)?.window,
  });
  const pickerAnchor = (contents: Electron.WebContents, anchor: Electron.Rectangle | null): Electron.Rectangle => {
    const page = windowOf(contents)?.pageBounds;
    const zoom = contents.getZoomFactor();
    // shortcut: assumes the page fills its area unscaled; device emulation can misplace the card until it reports its offset.
    return page && anchor
      ? {
          x: page.x + anchor.x * zoom,
          y: page.y + anchor.y * zoom,
          width: anchor.width * zoom,
          height: anchor.height * zoom,
        }
      : { x: 0, y: 0, width: 0, height: 0 };
  };
  const extensionLoaded = (id: string) => !!daily.extensions.getExtension(id);
  const privacyEnabled = (service: PrivacyService) => privacyServiceValue(settings.get(), service, extensionLoaded);
  const forgetPrivacyOverrides = (id: string) => {
    const overrides = settings.get().privacyOverrides;
    const kept = Object.fromEntries(Object.entries(overrides).filter(([, override]) => override.extensionId !== id));
    if (Object.keys(kept).length < Object.keys(overrides).length) updateSettings({ privacyOverrides: kept });
  };
  installPasswordHandlers({
    askMessage: sitePrompts.askMessage,
    storeFor: (contents) => dataFor(contents)?.passwords ?? null,
    savesPasswords: (contents) =>
      privacyEnabled('passwordSavingEnabled') &&
      isRegularSession(sessions, contents.session) &&
      !certificates.hasException(contents.mainFrame.url) &&
      windows.some((window) => window.tabs.hasContents(contents)),
    parentOf: (contents) => settingsParent(contents) ?? windowOf(contents)?.window,
    isSettingsFrame,
    chooseAccount: (parent, choices, anchor, contents, filter) =>
      autofillPicker.choose({
        window: parent,
        contents,
        anchor: pickerAnchor(contents, anchor),
        focus: anchor?.focus,
        title: t('loginPicker.title', { host: new URL(contents.mainFrame.url).host }),
        items: choices.map(({ id, username }) => ({
          id,
          title: username || t('passwordsPanel.noUsername'),
          muted: !username,
        })),
        filter,
        manageLabel: t('loginPicker.manage'),
        manage: () => settingsWindow.open('passwords'),
      }),
    onChange: () => broadcastPasswords((contents) => dataFor(contents)?.passwords.view() ?? null),
  });
  installAutofillHandlers({
    storeFor: (contents) => dataFor(contents)?.autofill ?? null,
    allowed: (contents) =>
      isRegularSession(sessions, contents.session) &&
      !certificates.hasException(contents.getURL()) &&
      windows.some((window) => !window.isPrivate && !window.isDeveloper && window.tabs.activeContents() === contents),
    enabled: (kind) => privacyEnabled(kind === 'card' ? 'autofillCreditCardEnabled' : 'autofillAddressEnabled'),
    parentOf: (contents) => windows.find((window) => window.tabs.hasContents(contents))?.window,
    changed: () => broadcastAutofill((contents) => dataFor(contents)?.autofill.view() ?? null),
    choose: (parent, origin, choices, anchor, contents) =>
      autofillPicker.choose({
        window: parent,
        contents,
        anchor: pickerAnchor(contents, anchor),
        focus: anchor?.focus,
        title: t('autofill.fillOnSite', { host: new URL(origin).host }),
        items: choices.map(({ id, kind, label, detail }) => ({
          id,
          title: label,
          detail,
          icon: kind === 'card' ? 'card' : 'home',
        })),
        manageLabel: t('autofill.manage'),
        manage: () => settingsWindow.open('autofill'),
      }),
  });
  installOneTimeCodeHandlers({
    allowed: (contents) =>
      isRegularSession(sessions, contents.session) &&
      !certificates.hasException(contents.getURL()) &&
      windows.some((window) => !window.isPrivate && !window.isDeveloper && window.tabs.activeContents() === contents),
    mailTabs: () =>
      webContents
        .getAllWebContents()
        .filter(
          (contents) =>
            isRegularSession(sessions, contents.session) &&
            windows.some((window) => !window.isPrivate && !window.isDeveloper && window.tabs.hasContents(contents)),
        ),
    parentOf: (contents) => windows.find((window) => window.tabs.hasContents(contents))?.window,
    choose: (parent, origin, codes, anchor, contents) =>
      autofillPicker.choose({
        window: parent,
        contents,
        anchor: pickerAnchor(contents, anchor),
        focus: anchor?.focus,
        title: t('autofill.fillOnSite', { host: new URL(origin).host }),
        items: codes.map(({ code, source, context }) => ({
          id: code,
          title: code,
          detail: `${context} · ${source}`,
          icon: 'key',
        })),
        emptyLabel: t('oneTimeCode.none'),
      }),
  });

  const bookmarksChanged = () => {
    pushState();
    reloadPages(BOOKMARKS_URL);
  };

  const downloadManager = new DownloadManager({
    store: downloads,
    profileOf: (browsing) => sessionDataProfile(browsing) ?? null,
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
  extensionBridge.attachLibrary({ history, bookmarks, downloads, downloadManager, bookmarksChanged });
  closedTabStore.onChange = () => extensionBridge.sessionsChanged();
  extensionBridge.attachBrowserApis({
    closedTabs: () => closedTabs,
    reopenClosed: (id) => {
      const window = mainWindow();
      const before = closedTabs.length;
      window?.tabs.reopenClosed(id ?? undefined);
      return window && closedTabs.length < before ? window.tabs.activeContents() : null;
    },
    topSites: (limit) => history.topPages(limit),
    readingList,
    readingListChanged,
    searchUrl: (text) => buildSearchUrl(searchEngine(), text),
    clearLibrary: (since, kinds) => clearLibrary(since, kinds),
    clearCache: () => daily.clearCache(),
    clearStorage: async (storages, origins) =>
      void (await Promise.all(
        (origins ?? [undefined]).map((origin) =>
          daily.clearStorageData({ storages: storages as Electron.ClearStorageDataOptions['storages'], origin }),
        ),
      )),
  });
  extensionBridge.attachPrivacy({
    get: (id, service) => ({
      value: privacyEnabled(service),
      levelOfControl: levelOfControl(settings.get().privacyOverrides, service, id, extensionLoaded),
    }),
    set: (id, service, value) => {
      const { [service]: current, ...rest } = settings.get().privacyOverrides;
      if (value === null && current?.extensionId !== id) return;
      updateSettings({ privacyOverrides: value === null ? rest : { ...rest, [service]: { extensionId: id, value } } });
    },
    webRtcPolicy: () => webRtcPolicy(settings.get().proxy),
  });
  const netRequest = new NetRequestRules(daily, path.join(userData, 'extension-net-rules.json'));
  extensionBridge.attachNetRequest(netRequest);
  const installEvents = new InstallEvents(daily, path.join(userData, 'extension-versions.json'), (id, details) =>
    extensionBridge.dispatchInstalled(id, details),
  );

  const agentTokens = new AgentTokenStore(userData, safeStorageCipher);
  const focusedFirst = () => (current ? [current, ...windows.filter((window) => window !== current)] : windows);
  const projectAgents = new Map<AgentProject, { token: string; host: BridgeHost }>();
  const projectAgent = (window: YalqenWindow, project: AgentProject) => {
    let agent = projectAgents.get(project);
    if (!agent) {
      const host = createElectronHost(
        () => [window.tabs],
        agentActions,
        (url) => window.projectIncludes(project, url),
      );
      agent = { token: generateToken(), host };
      projectAgents.set(project, agent);
    }
    return agent;
  };
  const agentActions = new ActionRunner({
    policy: () => settings.get().agentActions,
    windows: () => focusedFirst().map((window) => window.agentActionWindow()),
    inScope: (url) => isInScope({ url, isPrivate: false }, settings.get().agentOrigins),
  });
  const agentBridge = new AgentBridge({
    enabled: () => settings.get().agentBridge,
    host: createElectronHost(() => focusedFirst().map((window) => window.tabs), agentActions),
    token: () => agentTokens.get(),
    scopedHost: (token) => [...projectAgents.values()].find((agent) => tokenMatches(token, agent.token))?.host ?? null,
    version: app.getVersion(),
    onChange: () => {
      eachWindow((window) => window.tabs.syncAgent());
      broadcastAgentBridge(agentView());
      repairAgentConnections();
    },
    onTraces: (body) => {
      if (!settings.get().agentTracing) return;
      const spans = parseOtlpTraces(body);
      eachWindow((window) => {
        for (const tab of window.tabs.observedTabs()) tab.agent?.addSpans(spans);
      });
    },
  });
  const mcpEndpoint = (): McpEndpoint | null => {
    const port = agentBridge.port;
    return port ? { url: mcpUrl(port), token: agentTokens.get() } : null;
  };
  let connectionsRevision = 0;
  const connectionsChanged = () => {
    connectionsRevision++;
    broadcastAgentBridge(agentView());
  };
  let repairedFor = '';
  const repairAgentConnections = () => {
    const endpoint = mcpEndpoint();
    const key = endpoint ? `${endpoint.url} ${endpoint.token}` : '';
    if (!endpoint || key === repairedFor) return;
    repairedFor = key;
    void repairConnections(endpoint).then(
      (repaired) => repaired.length > 0 && connectionsChanged(),
      () => undefined,
    );
  };
  const agentView = (): AgentBridgeView => {
    const status = agentBridge.status();
    const port = status.port;
    return {
      ...status,
      url: port ? mcpUrl(port) : null,
      claudeCommand: port ? setupSnippet('claude', port, '<token>') : null,
      codexConfig: port ? setupSnippet('codex', port, '<token>') : null,
      otelConfig: port ? setupSnippet('otel', port, '<token>') : null,
      observedTabs: windows.reduce((count, window) => count + window.tabs.observedTabs().length, 0),
      connectionsRevision,
    };
  };
  registerAgentBridgeIpc({
    view: agentView,
    snippet: (kind) => agentBridge.snippet(kind),
    regenerateToken: () => {
      agentTokens.regenerate();
      broadcastAgentBridge(agentView());
      repairAgentConnections();
    },
    connections: async () => {
      const endpoint = mcpEndpoint();
      return endpoint ? connectionStates(endpoint) : null;
    },
    connect: async (id) => {
      const endpoint = mcpEndpoint();
      if (!endpoint) return { ok: false, reason: 'failed', detail: 'The agent connection is not running.' };
      const result = await DEFAULT_TARGETS[id].connect(endpoint);
      connectionsChanged();
      return result;
    },
    disconnect: async (id) => {
      const result = await DEFAULT_TARGETS[id].disconnect();
      connectionsChanged();
      return result;
    },
  });

  handleCertificateErrors(certificates, (browsing) => eachSession(sessions).includes(browsing));
  const adBlocker = new AdBlocker(
    [daily, privateBrowsing],
    path.join(userData, 'adblock-engine.bin'),
    (session, url) => siteProtections.isAllowed('adBlocking', url, session === privateBrowsing),
    (details) => threatGuard.blocked(details),
    (session, details) => netRequest.decide(session, details),
    (session, details) => localPageVerdict(details, session !== privateBrowsing),
  );
  adBlocker.setEnabled(settings.get().adBlocking);
  const searchEngine = () => resolveSearchEngine(settings.get().searchEngine, settings.get().customSearchTemplate);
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
      const space = current?.tabs.activeSpaceId ?? DEFAULT_SPACE_ID;
      return importBrowser(name, {
        importBookmarks: (file) => context.importBookmarks(file, space),
        importHistory: (file) => context.importHistory(file, space),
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
    onClosed: (kind) => {
      const status = updater.status();
      if (kind === 'update' && status.state === 'ready') settings.update({ dismissedUpdate: status.version });
      announceUpdate();
    },
    onInstall: () => void updater.install(),
  });
  const whatsNewLog = new WhatsNewLog(userData);
  const announceUpdate = () => {
    const status = updater.status();
    const window = mainWindow();
    if (status.state !== 'ready' || settings.get().dismissedUpdate === status.version) return;
    if (window && !whatsNew.isOpen) void whatsNew.open(window.window, 'update', status.version);
  };
  setPageAccent(accentHex(settings.get().accentColor));
  nativeTheme.themeSource = settings.get().theme;
  let deviceId = DEFAULT_DEVICE_ID;

  const privacyControllers = (overrides: PrivacyOverrides) =>
    Object.fromEntries(
      Object.entries(overrides).flatMap(([service, { extensionId }]) => {
        const name = daily.extensions.getExtension(extensionId)?.name;
        return name ? [[service, name]] : [];
      }),
    );
  const settingsView = (): SettingsView => {
    const { version: _version, ...values } = settings.get();
    return {
      values,
      downloadDirectory: values.downloadDirectory ?? app.getPath('downloads'),
      defaultBrowser: isDefaultBrowser(),
      engines: SEARCH_ENGINES.map(({ id, label }) => ({ id, label })),
      customTemplateValid: isValidSearchTemplate(values.customSearchTemplate),
      version: app.getVersion(),
      update: updater.status(),
      threatLists: threatLists.view(),
      spaces: [{ id: DEFAULT_SPACE_ID, name: t('spaces.default'), icon: null }, ...workspaces.spaces()],
      spaceShares: workspaces.profiles(),
      privacyControllers: privacyControllers(values.privacyOverrides),
      proxyStatus: proxy.status(),
    };
  };
  const updater = new Updater({
    load: app.isPackaged && !bench && !updatedByPackageManager() ? loadAutoUpdater : null,
    managed: app.isPackaged && !bench && updatedByPackageManager(),
    automatic: () => settings.get().autoUpdate,
    onChange: () => {
      broadcastSettings(settingsView());
      pushState();
      announceUpdate();
    },
    beforeInstall: () => quit.prepareUpdate(),
  });
  let refreshAppMenu = () => {};
  const updateSettings = (patch: unknown) => {
    const previous = settings.get();
    const next = settings.update(patch);
    if (!next || next === previous) return next;
    if (JSON.stringify(next.shortcuts) !== JSON.stringify(previous.shortcuts)) refreshAppMenu();
    if (next.threatProtection && !previous.threatProtection) void threatLists.update();
    if (next.defaultZoom !== previous.defaultZoom) eachWindow((window) => window.tabs.applyDefaultZoom());
    if (next.secureDns !== previous.secureDns) app.configureHostResolver(hostResolverOptions(next.secureDns));
    proxy.apply(next.proxy);
    nativeTheme.themeSource = next.theme;
    if (next.darkSites !== previous.darkSites) refreshAppMenu();
    if (
      next.darkSites !== previous.darkSites ||
      JSON.stringify([next.darkSitesAlways, next.darkSitesNever]) !==
        JSON.stringify([previous.darkSitesAlways, previous.darkSitesNever])
    ) {
      boosts.refreshAll();
      eachWindow((window) => window.tabs.refreshPageColors());
    }
    if (next.accentColor !== previous.accentColor) {
      setPageAccent(accentHex(next.accentColor));
      eachWindow((window) => window.tabs.syncNewTabMarkColors());
    }
    if (
      next.discardAfterMinutes > 0 !== previous.discardAfterMinutes > 0 ||
      JSON.stringify(next.keepAwakeSites) !== JSON.stringify(previous.keepAwakeSites)
    )
      eachWindow((window) => window.tabs.applyFreezeSetting());
    if (next.historyMonths !== previous.historyMonths) {
      for (const library of profileStores.loaded()) library.history.expire();
      reloadPages(HISTORY_URL);
    }
    if (next.sameTabsEveryWindow && !previous.sameTabsEveryWindow) sharedTabs.join();
    if (!next.sameTabsEveryWindow && previous.sameTabsEveryWindow) sharedTabs.leave();
    if (next.autoUpdate !== previous.autoUpdate) updater.schedule();
    if (next.autoUpdateExtensions !== previous.autoUpdateExtensions && !bench) extensions.scheduleUpdates();
    if (process.platform === 'darwin') screenshots.setEnabled(next.screenshotsInDownloads);
    if (next.agentBridge !== previous.agentBridge) void agentBridge.sync();
    else if (next.agentOrigins !== previous.agentOrigins) eachWindow((window) => window.tabs.syncAgent());
    if (next.agentTracing !== previous.agentTracing) eachWindow((window) => window.tabs.refreshRequestRules());
    adBlocker.setEnabled(next.adBlocking);
    applyCookieBlocking(sessions, next.blockThirdPartyCookies, cookiesAllowed);
    for (const service of Object.keys(PRIVACY_SERVICES) as PrivacyService[])
      if (
        privacyServiceValue(next, service, extensionLoaded) !==
          privacyServiceValue(previous, service, extensionLoaded) ||
        next.privacyOverrides[service]?.extensionId !== previous.privacyOverrides[service]?.extensionId
      )
        extensionBridge.privacyChanged(service);
    pushState();
    broadcastSettings(settingsView());
    if (next.syncFolder !== previous.syncFolder) folderSync?.start();
    else folderSync?.changed();
    return next;
  };

  // shortcut: only the first regular window's pins sync; a per-window pin set would need its own sync key.
  const isSharedWindow = (window: YalqenWindow) => !window.isPrivate && !window.isDeveloper && window.webApp === null;
  const syncWindow = () => windows.find(isSharedWindow) ?? null;
  const phoneLink: PhoneLink = new PhoneLink({
    directory: userData,
    cipher: safeStorageCipher,
    folder: () => syncFolder(),
    visits: (after, until, limit) => history.between(after, until, limit),
    tabs: () => {
      const front = focusedFirst().find(isSharedWindow) ?? null;
      return windows.filter(isSharedWindow).flatMap((window) => {
        const saved = window.tabs.toSavedWindow();
        return saved.tabs
          .filter((tab) => isWebUrl(tab.url))
          .map(({ id, url, title }) =>
            window === front && id === saved.activeTabId ? { url, title, active: true as const } : { url, title },
          );
      });
    },
    importVisits: (visits) => {
      if (history.importVisits(visits) > 0) reloadPages(HISTORY_URL);
    },
    onLinkChange: () => folderSync?.start(),
    onFile: () => folderSync?.check(),
  });
  const syncFolder = (): string | null => settings.get().syncFolder ?? phoneLink.folder;
  folderSync = new FolderSync({
    directory: userData,
    folder: syncFolder,
    collect: () => {
      const window = syncWindow();
      if (!window) return null;
      const { version: _version, ...values } = settings.get();
      const spaces = workspaces.syncedSpaces();
      const ids = [DEFAULT_SPACE_ID, ...spaces.map((space) => space.id)];
      return {
        settings: withoutLocalKeys(values),
        spaces,
        pins: Object.fromEntries(ids.map((id) => [id, pinsOf(window.tabs.toSavedWindow(id))])),
      };
    },
    apply: (state, removableSpaces) => {
      const window = syncWindow();
      if (!window) return false;
      const patch = parseSettingsFile(JSON.stringify({ format: SETTINGS_FILE_FORMAT, settings: state.settings }));
      if (patch) updateSettings(patch);
      if (workspaces.applySyncedSpaces(state.spaces, removableSpaces)) workspacesChanged();
      const known = new Set([DEFAULT_SPACE_ID, ...workspaces.spaces().map((space) => space.id)]);
      for (const [id, pins] of Object.entries(state.pins)) {
        if (!known.has(id) || samePins(pins, pinsOf(window.tabs.toSavedWindow(id)))) continue;
        const saved = pinsWindow(pins);
        if (saved) window.tabs.replacePins(saved, id);
      }
      return true;
    },
  });

  const exchangeRates = new ExchangeRates({ endpoint: bench ? null : RATES_ENDPOINT });
  const context: AppContext = {
    icon: appIcon,
    daily,
    privateBrowsing,
    developer,
    requestRules,
    settings,
    siteProtections,
    commandBar,
    findBar,
    confirmDialog,
    sitePrompts,
    autofillPicker,
    importScreen,
    whatsNew,
    library: libraryForSpace,
    spaceProfile: (space) => workspaces.profile(space),
    repoPrompt,
    defaultBrowserCard: async (action) => {
      // macOS confirms the change in its own dialog after this returns, so the card cannot wait for the answer.
      settings.update({ defaultBrowserPromptDismissed: true });
      if (action === 'make') await makeDefaultBrowser();
      await refreshDefaultBrowser();
      broadcastSettings(settingsView());
    },
    chatPreferences,
    downloads,
    favorites,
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
    closedTabs,
    onClosedTabsChange: () => closedTabStore.changed(),
    onInterfaceStuck: (window) => {
      if (window.window.isDestroyed()) return;
      void dialog
        .showMessageBox(window.window, {
          type: 'error',
          message: t('window.interfaceStuck'),
          detail: t('window.interfaceStuckDetail'),
          buttons: [t('settings.restart'), t('profiles.cancel')],
          defaultId: 0,
          cancelId: 1,
        })
        .then(({ response }) => {
          if (response === 0) relaunch();
        });
    },
    clearClosedTabs: () => {
      closedTabStore.clearSince(0);
      store.forgetCopies();
    },
    pageTheme: fs.readFileSync(rendererPath('tokens.css'), 'utf8'),
    permissionsFor,
    openAppLink: (contents, url, isPrivate) => {
      void appLinks.ask(contents, url, contents.getURL(), isPrivate).then((open) => {
        if (open) void shell.openExternal(url).catch(() => {});
      });
    },
    zoomFor: (isPrivate) => (isPrivate ? privateZoom : zoom),
    searchEngine,
    exchangeRates,
    downloadActions: (window) => downloadManager.actions(() => window.tabs.openDownloads()),
    downloadsChanged,
    toggleBookmark: (url, title, space) => {
      const { bookmarks: store } = libraryForSpace(space);
      const existing = store.find(url);
      if (existing) store.remove(existing.id);
      else store.add(url, title);
      bookmarksChanged();
    },
    bookmarkTabs: (tabs, space) => {
      const { bookmarks: store } = libraryForSpace(space);
      for (const { url, title } of tabs) if (!store.has(url)) store.add(url, title);
      bookmarksChanged();
    },
    runBookmarksCommand: (command, params, space) => {
      if (runBookmarksCommand(libraryForSpace(space).bookmarks, command, params)) bookmarksChanged();
    },
    importBookmarks: async (file, space) => {
      const result = await importBookmarkFile(libraryForSpace(space).bookmarks, file, workspaces);
      if (result.bookmarks > 0 || result.folders > 0) bookmarksChanged();
      if (result.workspaces) workspacesChanged();
      return result;
    },
    importHistory: async (file, space) => {
      const store = libraryForSpace(space).history;
      const result = await (isFirefoxPlaces(file) ? importFirefoxHistory : importChromiumHistory)(store, file);
      if (result.visits > 0) reloadPages(HISTORY_URL);
      return result;
    },
    runDownloadsCommand: (command, params, contents) => downloadManager.runCommand(command, params, contents),
    updateSettings,
    deviceId: () => deviceId,
    openWindow: (options) => openWindow(options),
    switchProfile: (profile, from) => {
      const target = [...windows].reverse().find((window) => window.profile === profile);
      if (target) target.focus();
      else openWindow({ developer: profile === 'developer', isPrivate: profile === 'private', from });
    },
    onWindowChange: (persist, window) => {
      if (persist) sharedTabs.changed(window.tabs);
      if (persist && !quit.isQuitting) {
        store.scheduleSave(sessionSnapshot, persist === 'lazy' ? LAZY_SAVE_DELAY_MS : undefined);
        folderSync?.changed();
      }
    },
    sharedTabActivity: (window, link) => sharedTabs.activityOf(window.tabs, link),
    onPrivateTabsClosed: () => {
      if (windows.some((window) => !window.isDeveloper && window.tabs.hasPrivateTabs)) return;
      siteProtections.clearPrivate();
      privatePermissions = new PermissionStore(null);
      privateZoom = new ZoomStore(null, defaultZoom);
      downloads.removePrivate();
      downloadsChanged();
      forgetSessionData(privateBrowsing);
    },
    onDeveloperTabsClosed: () => {
      if (windows.some((window) => window.isDeveloper || window.tabs.hasDeveloperTabs)) return;
      forgetSessionData(developer);
    },
    onWindowFocus: (window) => {
      current = window;
      folderSync?.check();
      if (process.platform === 'win32') void refreshDefaultBrowser().then(() => broadcastSettings(settingsView()));
    },
    onWindowClosing: (window) => {
      if (quit.isQuitting) return;
      if (windows.length === 1) {
        quit.lastWindowClosing();
        return;
      }
      const index = windows.indexOf(window);
      if (index >= 0) windows.splice(index, 1);
      store.scheduleSave(sessionSnapshot);
    },
    agentScope: (url, privateBrowsing) =>
      agentBridge.port !== null && isInScope({ url, isPrivate: privateBrowsing }, settings.get().agentOrigins),
    agentConnection: async (window, project) => {
      if (!settings.get().agentBridge) updateSettings({ agentBridge: true });
      await agentBridge.sync();
      if (agentBridge.port === null) throw new Error('Agent connection unavailable');
      return { url: mcpUrl(agentBridge.port), token: projectAgent(window, project).token };
    },
    releaseAgentConnection: (project) => projectAgents.delete(project),
    onWindowClosed: (window) => {
      const index = windows.indexOf(window);
      if (index >= 0) windows.splice(index, 1);
      if (window.isDeveloper && !windows.some((other) => other.isDeveloper || other.tabs.hasDeveloperTabs))
        forgetSessionData(developer);
      if (current === window) current = windows.at(-1) ?? null;
      if (!windows.length) settingsWindow.close();
    },
    openSettings: (pane) => settingsWindow.open(pane),
  };

  const openWindow = (options: WindowOptions): YalqenWindow => {
    const window = new YalqenWindow(context, options);
    windows.push(window);
    current = window;
    if (!window.isPrivate && !window.webApp) sharedTabs.join(window.tabs);
    if (!window.isPrivate) watchExtensionWindow(window);
    return window;
  };

  const internalPages = loadInternalPages({
    newTab: rendererPath('newtab.html'),
    newTabScript: rendererPath('newtab-suggestions.js'),
    history: rendererPath('history.html'),
    downloads: rendererPath('downloads.html'),
    bookmarks: rendererPath('bookmarks.html'),
    readingList: rendererPath('reading-list.html'),
    workspaces: rendererPath('workspaces.html'),
    boosts: rendererPath('boosts.html'),
    easels: rendererPath('easels.html'),
    settings: rendererPath('settings.html'),
  });
  const servePages = (browsing: Session, isPrivate: boolean) => {
    // Private and developer sessions keep their own data out, so they read the shared pool as before.
    const library = () => libraryFor(browsing);
    const profile = sessionDataProfile(browsing) ?? null;
    serveInternalPages(browsing, internalPages, {
      history: {
        list: (...args) => library().history.list(...args),
        count: (...args) => library().history.count(...args),
      },
      phone: () => (isPrivate ? null : phoneLink.phone),
      archived: () => (isPrivate ? [] : closedTabs),
      downloads: { list: () => downloads.list(profile), changes: downloadManager.changes },
      bookmarks: (query) => ({
        folders: library().bookmarks.folders(),
        bookmarks: library().bookmarks.bookmarks(query),
      }),
      showDefaultBrowserPrompt: () =>
        !isPrivate && !isDefaultBrowser() && !settings.get().defaultBrowserPromptDismissed,
      showRepoPrompt: () => !isPrivate && repoPrompt.take(),
      engine: () => searchEngine().label,
      accent: () => accentHex(settings.get().accentColor),
      suggestions: (query) => {
        const matches = suggest(query, {
          tabs: [],
          bookmarks: library().bookmarks.suggestions(),
          history: isPrivate ? EMPTY_HISTORY_INDEX : library().history.index(),
        });
        // shortcut: the page sees freshly loaded rates on its next keystroke, push them to it if that feels slow.
        if (conversionOf(query, getLocale())) exchangeRates.refresh(() => {});
        const answer = answerFor(query, exchangeRates.table(), getLocale());
        return answer ? [answer, ...matches] : matches;
      },
    });
  };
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
    applyCookieBlocking(sessions, settings.get().blockThirdPartyCookies, cookiesAllowed);
    watchAccountChoices(browsing, pickAccount);
    routeSystemPasskeys?.(browsing);
    addPermissionHandlers(browsing, false);
    addDisplayMediaHandler(browsing);
    downloadManager.watch(browsing, false);
    adBlocker.addSession(browsing);
    servePages(browsing, false);
    return browsing;
  };

  const appMenuHost: AppMenuHost = {
    current: () => current,
    openWindow,
    settings,
    updateSettings,
    updater,
    toggleBookmark: context.toggleBookmark,
    showWhatsNew: (window) =>
      void whatsNew.openFocused(window.window, WHATS_NEW[0].version, window.tabs.activeContents()),
    installWebApp: (window) => {
      const contents = window.tabs.activeContents();
      if (
        !contents ||
        window.isPrivate ||
        window.isDeveloper ||
        contents.session !== daily ||
        certificates.hasException(contents.getURL())
      ) {
        void dialog.showMessageBox(window.window, { type: 'info', message: t('webApps.unavailable') });
        return;
      }
      void webApps.install(
        window.window,
        contents,
        () =>
          window.tabs.activeContents() === contents &&
          contents.session === daily &&
          !certificates.hasException(contents.getURL()),
      );
    },
    manageWebApps: (window) => webApps.show(window.window),
    saveReadingPage: (window) => {
      const page = window.tabs.snapshotFor();
      const store = libraryForSpace(window.tabs.activeSpaceId).readingList;
      if (page && saveReadingPage(store, { ...page, developer: window.isDeveloper })) {
        readingListChanged();
        window.tabs.openReadingList();
      } else void dialog.showMessageBox(window.window, { type: 'info', message: t('readingList.saveFailed') });
    },
    hideElement: async (window) => {
      const picked = await window.pickOnPage(pickedSelector);
      if (!picked) return;
      const origin = boostOrigin(picked.url);
      window.showNotice([
        t(origin && boosts.hide(origin, picked.value) ? 'boosts.elementHidden' : 'boosts.hideFailed'),
      ]);
    },
    clipToEasel: async (window) => {
      const picked = await window.pickOnPage(captureClip);
      if (!picked) return;
      const { url, value: clip } = picked;
      const name = clip && easels.clip({ ...clip, url, title: window.tabs.activePage()?.title ?? url });
      window.showNotice([name ? t('easels.clipped', { name }) : t('easels.clipFailed')]);
    },
    deviceId: () => deviceId,
    selectDevice: (id) => {
      deviceId = id;
    },
  };
  refreshAppMenu = () => installAppMenu(appMenuHost);
  refreshAppMenu();

  registerWindowIpc(ipcMain, { windows, accent: () => accentHex(settings.get().accentColor) });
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
  const clearLibrary = (since: number, request: { history: boolean; downloads: boolean }) => {
    if (request.history) {
      for (const library of knownLibraries()) library.history.clearSince(since);
      closedTabStore.clearSince(since);
      store.forgetCopies();
      reloadPages(HISTORY_URL);
      reloadPages(NEW_TAB_URL);
    }
    if (request.downloads) {
      downloads.removeSince(since);
      downloadsChanged();
    }
  };
  const clearData = async (request: ClearDataRequest) => {
    clearLibrary(clearSince(request.range, Date.now()), request);
    const regular = regularSessions();
    if (request.siteData) {
      await Promise.all(regular.map((browsing) => browsing.clearStorageData()));
      storageOrigins.clear();
      clearLocalPages();
    }
    if (request.cache) await Promise.all(regular.map((browsing) => browsing.clearCache()));
  };
  const showImportMenu = (kind: 'bookmarks' | 'history', contents: WebContents) => {
    const window = settingsParent(contents) ?? windowOf(contents)?.window;
    if (!window) return;
    const firefox = firefoxProfiles();
    const space = (windowOf(contents) ?? current)?.tabs.activeSpaceId ?? DEFAULT_SPACE_ID;
    const menu =
      kind === 'bookmarks'
        ? bookmarkImportMenu(
            [...chromiumProfiles('Bookmarks'), ...arcSidebarSources(), ...firefox],
            (file) => void importBookmarksWithDialog(window, (source) => context.importBookmarks(source, space), file),
          )
        : historyImportMenu(
            [...chromiumProfiles('History'), ...firefox],
            (file) => void importHistoryWithDialog(window, (source) => context.importHistory(source, space), file),
          );
    Menu.buildFromTemplate(menu.submenu).popup({ window });
  };
  const relaunch = () =>
    quit.relaunch(() => {
      app.releaseSingleInstanceLock();
      app.relaunch({ args: profileArguments(process.argv.slice(1), persistentProfiles.id) });
    });
  registerSettingsIpc({
    view: settingsView,
    checkProxy: () => proxy.check(),
    profiles: persistentProfiles,
    update: updateSettings,
    clearData,
    showImportMenu,
    showImportScreen: async (contents) => {
      const window = settingsParent(contents) ?? windowOf(contents)?.window;
      const browsers = importableBrowsers();
      if (browsers.length === 0) showImportMenu('bookmarks', contents);
      else if (window) await importScreen.open(window, browsers, contents);
    },
    updater,
    phoneLink,
    relaunch,
    requestRules,
    permissionsFor: (contents) => dataFor(contents)?.permissions ?? null,
    siteIcons: (domains) => history.siteIcons(domains),
    onRequestRulesSaved: () => eachWindow((window) => window.tabs.refreshRequestRules()),
    setSpaceTheme: (id, theme) => {
      if (workspaces.setTheme(id, theme)) workspacesChanged();
    },
    spaceAction: async (action, id, value) => {
      const result = await runSpaceAction(action, id, value);
      if (result !== null) workspacesChanged();
      return result;
    },
  });

  const stopMemorySaver = startMemorySaver({
    tabSets: () => windows.map((window) => window.tabs),
    afterMinutes: () => settings.get().discardAfterMinutes,
  });
  const stopPressureRelay =
    process.platform === 'linux'
      ? relayMemoryPressure(() => windows.find((window) => !window.uiContents.isDestroyed())?.uiContents)
      : () => {};
  const stopLiveFolders = liveFolderRefresher.start();
  const stopAutoArchive = startAutoArchive({
    tabSets: () => windows.map((window) => window.tabs),
    afterHours: () => settings.get().autoArchiveHours,
  });

  app.on('before-quit', (event) => quit.beforeQuit(event));
  app.on('will-quit', () => {
    phoneLink.stop();
    folderSync?.flush();
    folderSync?.stop();
    persistentProfiles.stop();
    stopMemorySaver();
    stopPressureRelay();
    stopAutoArchive();
    stopLiveFolders();
    void agentBridge.stop();
    updater.stop();
    downloadManager.destroy();
    screenshots.setEnabled(false);
    adBlocker.destroy();
    threatLists.stop();
    commandBar.destroy();
    findBar.destroy();
    confirmDialog.destroy();
    autofillPicker.destroy();
    importScreen.destroy();
    whatsNew.destroy();
    extensionPopup.close();
    extensions.stopUpdates();
    extensions.saveNow();
    netRequest.saveNow();
    storageOrigins.saveNow();
    repoPrompt.saveNow();
    chatPreferences.saveNow();
    downloads.saveNow();
    liveFolders.saveNow();
    zoom.saveNow();
    profileStores.saveAll();
    closedTabStore.saveNow();
    requestRules.saveNow();
  });
  app.on('activate', () => {
    if (started && windows.length === 0 && !quit.isQuitting) openWindow({});
  });
  app.on('second-instance', () => {
    if (!started || quit.isQuitting) return;
    (current ?? openWindow({})).focus();
  });

  const prewarmCommandBar = () => {
    const warm = () => {
      bench?.mark('command-bar-prewarm');
      commandBar.prewarm();
    };
    current?.tabs.activeContents()?.once('did-stop-loading', warm);
    setTimeout(warm, COMMAND_BAR_PREWARM_MS);
  };

  const announceRelease = async () => {
    const release = releaseToAnnounce(app.getVersion(), whatsNewLog.seen(), process.platform);
    const window = mainWindow();
    if (release && window && (await whatsNew.open(window.window, 'news', release.version)))
      whatsNewLog.markSeen(release.version);
  };

  const openInitialWindows = () => {
    started = true;
    if (!bench) threatLists.start();
    const newProfile = store.isFirstLaunch();
    const firstLaunch = !bench && selectedProfile.profile.id === 'default' && newProfile;
    const saved = store.load();
    const restoring = settings.get().startupBehavior === 'restore' || saved?.resume === true;
    const savedWindows = saved?.windows ?? [];
    const restored = (restoring ? savedWindows : savedWindows.map(pinnedOnly)).filter(
      (window) => window.tabs.length > 0,
    );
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
    if (restored.length === 0) openWindow(first ? { url: first, space: routeExternal(first, external) } : {});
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
    const damaged = takeDamagedFiles();
    const notified = mainWindow();
    if (notified && damaged.restored.length + damaged.lost.length > 0 && !bench) {
      void dialog.showMessageBox(notified.window, {
        type: 'warning',
        message: t('storage.damagedTitle'),
        detail: [
          ...(damaged.restored.length ? [t('storage.damagedRestored', { files: damaged.restored.join(', ') })] : []),
          ...(damaged.lost.length ? [t('storage.damagedLost', { files: damaged.lost.join(', ') })] : []),
        ].join('\n\n'),
      });
    }
    if (firstLaunch) {
      const window = mainWindow();
      const browsers = importableBrowsers();
      if (window && browsers.length > 0) {
        void importScreen.open(window.window, browsers, window.tabs.activeContents());
      }
    }
    if (bench) return;
    if (newProfile) whatsNewLog.markSeen(app.getVersion());
    else setTimeout(() => void announceRelease(), WHATS_NEW_DELAY_MS);
  };

  void extensions.loadAll().then(() => {
    bench?.mark('extensions-loaded');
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
        window: () => current,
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
