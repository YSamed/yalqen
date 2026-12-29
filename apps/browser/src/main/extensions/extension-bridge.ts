import {
  app,
  ipcMain,
  type ContextMenuParams,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type ServiceWorkerMain,
  type Session,
  type WebContents,
} from 'electron';
import type { AddressSuggestion } from '../../shared/command-bar-types.js';
import {
  chromeWindow,
  ExtensionBridgeChannel,
  extensionIdOf,
  type ExtensionBridgeEvent,
  type ExtensionWindowState,
} from '../../shared/extension-bridge.js';
import type { PrivacyService } from '../../shared/privacy-services.js';
import { listOf, objectOf } from '../../shared/untyped.js';
import type { DownloadEntry } from '../library/downloads.js';
import { cookieUrl } from '../privacy/site-data.js';
import { ActionApi, type ActionState } from './action-api.js';
import { SilentAuthFlows } from './auth-flow.js';
import { ExtensionBrowserApis, type BrowserApiHost } from './browser-apis.js';
import { DebuggerApi } from './debugger-api.js';
import type { ExtensionBridgeHost, ExtensionCaller } from './extension-bridge-host.js';
import { ExtensionCaptures } from './extension-captures.js';
import { commandFor, opensAction } from './extension-commands.js';
import { extensionContexts } from './extension-contexts.js';
import { callCookies, chromeCookieChange, hostPermitted } from './extension-cookies.js';
import { ExtensionGrants } from './extension-grants.js';
import type { LibraryStores } from './extension-library.js';
import { ExtensionLibraryApi } from './extension-library-api.js';
import { permissionSet, type Manifest, type PermissionSet } from './extension-manifest.js';
import { ExtensionMenus, type MenuClickInfo } from './extension-menus.js';
import { ExtensionNativePorts } from './extension-native-ports.js';
import { frameList } from './extension-navigation.js';
import { ExtensionNotifications } from './extension-notifications.js';
import { ExtensionOmnibox } from './extension-omnibox.js';
import type { ExtensionPermissionRequests } from './extension-permission-requests.js';
import { allPermissions, hasPermissions, isEmpty } from './extension-permissions.js';
import { ExtensionPrivacy, type PrivacyServicesHost } from './extension-privacy.js';
import { ExtensionProxy } from './extension-proxy.js';
import { ExtensionReceivers } from './extension-receivers.js';
import { ExtensionSpeech } from './extension-speech.js';
import { ExtensionTabEvents } from './extension-tab-events.js';
import { ExtensionTabGroups } from './extension-tab-groups.js';
import { ExtensionTabs } from './extension-tabs.js';
import { ExtensionTabsApi } from './extension-tabs-api.js';
import { ExtensionWindowsApi } from './extension-windows-api.js';
import type { NativePortOwner } from './native-messaging.js';
import { NET_REQUEST_PERMISSIONS, type NetRequestRules } from './net-request.js';
import { SidePanelApi } from './side-panel-api.js';
import { UserScriptApi } from './user-script-api.js';

interface Caller extends ExtensionCaller {
  nativeOwner(): NativePortOwner;
}

type Handler = (extensionId: string, caller: Caller, ...args: unknown[]) => unknown;

// Answers the Chrome APIs that Electron lacks: takes the calls of extension pages and workers, checks who asks, and
// hands them to the module of that API.
export class ExtensionBridge {
  private readonly handlers: Record<string, Handler> = {
    [ExtensionBridgeChannel.createTab]: (id, { worker }, properties) => this.tabs.open(id, properties, worker),
    [ExtensionBridgeChannel.removeTabs]: (_id, _caller, ids) => this.tabs.close(ids),
    [ExtensionBridgeChannel.currentTab]: (id, { contents }) => this.tabs.describeTab(contents ?? null, id),
    [ExtensionBridgeChannel.cookies]: (id, _caller, method, details) =>
      callCookies(this.session.cookies, this.grants.of(id), method, details),
    [ExtensionBridgeChannel.windows]: (_id, { contents }) => this.windowsApi.list(contents),
    [ExtensionBridgeChannel.contextMenus]: (id, _caller, method, args) => this.contextMenus(id, method, args),
    [ExtensionBridgeChannel.notifications]: (id, _caller, method, args) => this.notifications.call(id, method, args),
    [ExtensionBridgeChannel.library]: (id, _caller, namespace, method, args) =>
      this.library.call(id, namespace, method, args),
    [ExtensionBridgeChannel.sidePanel]: (id, _caller, method, args) => this.sidePanel(id, method, args),
    [ExtensionBridgeChannel.action]: (id, _caller, method, args) => this.action(id, method, args),
    [ExtensionBridgeChannel.webAuthFlow]: (id, { worker }, details) => this.webAuthFlow(id, details, worker),
    [ExtensionBridgeChannel.netRequest]: (id, _caller, method, args) => this.callNetRequest(id, method, args),
    [ExtensionBridgeChannel.queryTabs]: (id, { contents }, query) => this.tabsApi.query(id, query, contents),
    [ExtensionBridgeChannel.windowCall]: (id, { worker }, method, args) =>
      this.windowsApi.call(id, method, args, worker),
    [ExtensionBridgeChannel.contexts]: (id, _caller, filter) =>
      extensionContexts(id, filter, { session: this.session, pages: this.tabs.pages(), host: this.host }),
    [ExtensionBridgeChannel.frames]: (id, _caller, tabId) => this.frames(id, tabId),
    [ExtensionBridgeChannel.omnibox]: (id, _caller, method, args) => this.omnibox.call(id, method, args),
    [ExtensionBridgeChannel.debuggerCall]: (id, { contents, worker }, method, args) =>
      this.debuggerApi.call(id, method, args, contents, worker),
    [ExtensionBridgeChannel.userScripts]: (id, _caller, method, args) => this.scripts.call(id, method, args),
    [ExtensionBridgeChannel.tabCall]: (id, caller, method, args) => this.tabsApi.call(id, method, args, caller),
    [ExtensionBridgeChannel.nativeMessaging]: (id, { nativeOwner }, method, args) => {
      this.grants.check(id, 'nativeMessaging');
      return this.nativePorts.call(id, nativeOwner(), method, args);
    },
    [ExtensionBridgeChannel.browserCall]: (id, { contents }, namespace, method, args) =>
      this.browserCall(id, namespace, method, args, contents),
  };
  private readonly handled = new WeakSet<ServiceWorkerMain>();
  private readonly grants = new ExtensionGrants();
  private menus = new ExtensionMenus();
  private readonly nativePorts = new ExtensionNativePorts();
  private readonly speech = new ExtensionSpeech((extensionId, requestId, event) =>
    this.receivers.sendTo(extensionId, 'tts.onUtteranceEvent', [requestId, event]),
  );
  private readonly receivers: ExtensionReceivers;
  private readonly tabs: ExtensionTabs;
  private readonly tabsApi: ExtensionTabsApi;
  private readonly tabEvents: ExtensionTabEvents;
  private readonly windowsApi: ExtensionWindowsApi;
  private readonly groups: ExtensionTabGroups;
  private readonly captures: ExtensionCaptures;
  private readonly library: ExtensionLibraryApi;
  private readonly privacy: ExtensionPrivacy;
  readonly proxy: ExtensionProxy;
  private readonly notifications: ExtensionNotifications;
  private readonly omnibox: ExtensionOmnibox;
  private readonly sidePanels: SidePanelApi;
  private readonly actions: ActionApi;
  private readonly silentAuth: SilentAuthFlows;
  private readonly debuggerApi: DebuggerApi;
  private readonly scripts: UserScriptApi;
  private netRequest: NetRequestRules | null = null;
  private browserApis: ExtensionBrowserApis | null = null;
  private permissionRequests: Pick<ExtensionPermissionRequests, 'request' | 'remove'> | null = null;
  private readonly reloading = new Set<string>();

  constructor(
    private readonly session: Session,
    private readonly host: ExtensionBridgeHost,
    preloadFile: string,
  ) {
    const { grants } = this;
    const receivers = new ExtensionReceivers(session);
    const tabs = new ExtensionTabs(
      host,
      grants,
      (windowId, name) => this.groups.groupId(windowId, name),
      (id, contents) => this.captures.wasInvoked(id, contents),
    );
    const deliver = (id: string, name: ExtensionBridgeEvent, args: unknown[], patienceMs?: number) =>
      receivers.deliver(id, name, args, patienceMs);
    const targetTab = (id: unknown, caller?: WebContents) => tabs.target(id, caller);
    const tabContents = (id: number) => tabs.byId(id);
    this.receivers = receivers;
    this.tabs = tabs;
    this.captures = new ExtensionCaptures(session, host, tabs, grants);
    this.library = new ExtensionLibraryApi(grants, receivers);
    this.privacy = new ExtensionPrivacy(grants, deliver);
    this.proxy = new ExtensionProxy(grants, deliver);
    this.windowsApi = new ExtensionWindowsApi(host, tabs);
    this.scripts = new UserScriptApi(session);
    this.debuggerApi = new DebuggerApi({
      tabs: () => tabs.list(),
      targetTab,
      checkPermission: (id) => grants.check(id, 'debugger'),
      sendTo: (id, name, args) => receivers.sendTo(id, name, args),
    });
    this.omnibox = new ExtensionOmnibox(session, deliver);
    this.notifications = new ExtensionNotifications(session, deliver, (id) => grants.check(id, 'notifications'));
    this.groups = new ExtensionTabGroups(host, {
      tabs: () => tabs.list(),
      targetTab,
      currentWindow: (caller) => tabs.currentWindow(caller),
      checkPermission: (id) => grants.check(id, 'tabGroups'),
      emit: (name, args) => receivers.emit(name, args, (id) => grants.has(id, 'tabGroups')),
    });
    this.tabsApi = new ExtensionTabsApi(session, host, tabs, this.groups, this.captures);
    this.sidePanels = new SidePanelApi(session, host, deliver, tabContents);
    this.actions = new ActionApi(session, host, tabContents);
    this.silentAuth = new SilentAuthFlows(session);
    this.tabEvents = new ExtensionTabEvents({
      host,
      tabs,
      grants,
      receivers,
      shortcut: (input, contents) => this.shortcut(input, contents),
      closed: (tabId) => {
        this.actions.dropTab(tabId);
        this.sidePanels.dropTab(tabId);
      },
    });
    this.listen(preloadFile);
    this.followExtensions();
    app.on('web-contents-created', (_event, contents) => {
      if (contents.session === session) this.tabEvents.watch(contents);
    });
  }

  private listen(preloadFile: string): void {
    const { session, receivers } = this;
    for (const type of ['service-worker', 'frame'] as const) {
      session.registerPreloadScript({ type, filePath: preloadFile, matches: ['chrome-extension://*/*'] });
    }
    session.serviceWorkers.on('running-status-changed', ({ versionId, runningStatus }) => {
      if (runningStatus === 'stopped') {
        receivers.removeWorker(versionId);
        this.nativePorts.workerStopped(versionId);
      } else if (!receivers.hasWorker(versionId)) this.attachWorker(versionId);
    });
    for (const [channel, handler] of Object.entries(this.handlers))
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        const caller = { contents: event.sender, nativeOwner: () => this.nativePorts.pageOwner(event) };
        return this.call(handler, this.frameExtension(event), caller, args);
      });
    ipcMain.on(ExtensionBridgeChannel.subscribe, ({ sender, senderFrame }) => {
      if (sender.session === session && senderFrame === sender.mainFrame) receivers.addPage(sender);
    });
    session.cookies.on('changed', (_event, cookie, cause, removed) => {
      const change = chromeCookieChange(cookie, cause, removed);
      if (!change) return;
      const url = cookieUrl(cookie);
      receivers.emit(
        'cookies.onChanged',
        [change],
        (id) => this.grants.has(id, 'cookies') && hostPermitted(this.grants.of(id).hosts, url),
      );
    });
  }

  private followExtensions(): void {
    const { extensions } = this.session;
    for (const extension of extensions.getAllExtensions()) this.grants.add(extension);
    extensions.on('extension-loaded', (_event, extension) => {
      this.grants.add(extension);
      this.menus.loaded(extension);
      // A restricted extension runs from a copy, and building that again drops the files of its user scripts.
      this.scripts.restore(extension);
    });
    extensions.on('extension-unloaded', (_event, { id }) => {
      this.grants.remove(id);
      if (!this.reloading.has(id)) this.forgetSetup(id);
      this.library.forget(id);
      this.silentAuth.cancel(id);
      this.nativePorts.forget(id);
      this.debuggerApi.forget(id);
      this.speech.forget(id);
      this.captures.forget(id);
    });
  }

  // What an extension shows in the browser interface only while it runs, unlike its menus.
  private forgetSetup(id: string): void {
    this.notifications.forget(id);
    this.sidePanels.forget(id);
    this.actions.forget(id);
  }

  private attachWorker(versionId: number): void {
    const worker = this.session.serviceWorkers.getWorkerFromVersionID(versionId);
    const extensionId = worker ? extensionIdOf(worker.scope) : null;
    if (!worker || !extensionId) return;
    this.receivers.addWorker(versionId, extensionId, worker);
    if (this.handled.has(worker)) return;
    this.handled.add(worker);
    const nativeOwner = this.nativePorts.workerOwner(versionId, worker);
    const caller = { worker, nativeOwner: () => nativeOwner };
    for (const [channel, handler] of Object.entries(this.handlers))
      worker.ipc.handle(channel, (_event, ...args: unknown[]) => this.call(handler, extensionId, caller, args));
  }

  private frameExtension(event: IpcMainInvokeEvent): string {
    const extensionId = event.sender.session === this.session ? extensionIdOf(event.senderFrame?.url ?? '') : null;
    if (!extensionId) throw new Error('Only extension pages can use this API');
    return extensionId;
  }

  private call(handler: Handler, extensionId: string, caller: Caller, args: unknown[]): unknown {
    if (!this.grants.knows(extensionId)) throw new Error('Unknown extension');
    return handler(extensionId, caller, ...args);
  }

  private frames(extensionId: string, tabId: unknown): Record<string, unknown>[] | null {
    this.grants.check(extensionId, 'webNavigation');
    const contents = typeof tabId === 'number' ? this.tabs.byId(tabId) : null;
    return contents && frameList(contents);
  }

  private contextMenus(extensionId: string, method: unknown, args: unknown): void {
    this.grants.check(extensionId, 'contextMenus');
    this.menus.call(extensionId, method, listOf(args));
  }

  private sidePanel(extensionId: string, method: unknown, args: unknown): unknown {
    this.grants.check(extensionId, 'sidePanel');
    if (typeof method !== 'string') throw new Error('Unsupported sidePanel method');
    return this.sidePanels.call(extensionId, method, listOf(args));
  }

  private action(extensionId: string, method: unknown, args: unknown): unknown {
    if (typeof method !== 'string') throw new Error('Unsupported action method');
    return this.actions.call(extensionId, method, listOf(args));
  }

  private async webAuthFlow(extensionId: string, details: unknown, worker?: ServiceWorkerMain): Promise<string> {
    this.grants.check(extensionId, 'identity');
    const task = worker && !worker.isDestroyed() ? worker.startTask() : null;
    try {
      return await this.silentAuth.launch(extensionId, details);
    } finally {
      task?.end();
    }
  }

  private callNetRequest(extensionId: string, method: unknown, args: unknown): Promise<unknown> {
    if (!NET_REQUEST_PERMISSIONS.some((permission) => this.grants.has(extensionId, permission)))
      throw new Error('Missing declarativeNetRequest permission');
    if (!this.netRequest || typeof method !== 'string') throw new Error('Unsupported declarativeNetRequest method');
    return this.netRequest.call(extensionId, method, listOf(args));
  }

  private browserCall(
    extensionId: string,
    namespace: unknown,
    method: unknown,
    raw: unknown,
    caller?: WebContents,
  ): unknown {
    if (typeof namespace !== 'string' || typeof method !== 'string') throw new Error('Unsupported method');
    const args = listOf(raw);
    if (namespace === 'privacy') return this.privacy.call(extensionId, method, args);
    if (namespace === 'proxy') return this.proxy.call(extensionId, method, args);
    if (namespace === 'permissions') return this.permissions(extensionId, method, args, caller);
    this.grants.check(extensionId, namespace);
    if (namespace === 'tts') return this.speech.call(extensionId, method, args);
    if (namespace === 'search' && method === 'query') return this.search(extensionId, args[0], caller);
    if (namespace === 'pageCapture' && method === 'saveAsMHTML') return this.captures.mhtml(extensionId, args[0]);
    if (namespace === 'tabCapture' && method === 'getMediaStreamId')
      return this.captures.streamId(extensionId, args[0], caller);
    if (!this.browserApis) throw new Error(`${namespace} is not available.`);
    return this.browserApis.call(namespace, method, args, {
      seesUrls: this.grants.seesUrls(extensionId),
      tab: (contents) => this.tabs.describe(contents, extensionId),
    });
  }

  private permissions(id: string, method: string, [query, clicked]: unknown[], caller?: WebContents): unknown {
    const manifest = this.grants.manifest(id);
    const wanted = permissionSet(query);
    if (method === 'getAll') return allPermissions(manifest);
    if (method === 'contains') return hasPermissions(manifest, wanted);
    if (method === 'remove') return this.permissionRequests?.remove(id, wanted);
    if (method !== 'request') throw new Error('Unsupported permissions method');
    if (hasPermissions(manifest, wanted)) return true;
    if (!(caller ? clicked === true : this.receivers.justUsed(id)))
      throw new Error('This function must be called during a user gesture');
    return this.permissionRequests?.request(id, wanted, caller);
  }

  private search(extensionId: string, query: unknown, caller?: WebContents): undefined {
    const { text, disposition, tabId } = objectOf(query);
    if (disposition !== undefined && tabId !== undefined) throw new Error('Cannot set both disposition and tabId.');
    const url = this.browserApis?.searchUrl(text);
    if (!url) throw new Error('search is not available.');
    if (disposition === 'NEW_TAB' || disposition === 'NEW_WINDOW') this.tabs.open(extensionId, { url, active: true });
    else void this.tabs.target(tabId, caller).loadURL(url);
    return undefined;
  }

  attachLibrary(stores: LibraryStores): void {
    this.library.attach(stores);
  }

  chooseDownloadName(entry: DownloadEntry): Promise<string | null> | null {
    return this.library.chooseDownloadName(entry);
  }

  attachPermissions(requests: Pick<ExtensionPermissionRequests, 'request' | 'remove'>): void {
    this.permissionRequests = requests;
  }

  /** What an extension may do from now on, before the reload that tells Electron. Waits until its worker knows too. */
  async permissionsChanged(id: string, manifest: Manifest, removed?: PermissionSet): Promise<void> {
    this.grants.add({ id, manifest });
    if (removed) void this.receivers.deliver(id, 'permissions.onRemoved', [removed]);
    await this.receivers.deliver(id, 'permissions.granted', [allPermissions(manifest).permissions]);
  }

  /** Reloads an extension whose permissions changed. It keeps its badge and side panel, unlike one that is turned off. */
  async reload(id: string, added: PermissionSet, load: () => Promise<unknown>): Promise<void> {
    this.reloading.add(id);
    try {
      await load();
    } finally {
      this.reloading.delete(id);
      if (!this.grants.knows(id)) this.forgetSetup(id);
    }
    if (!isEmpty(added)) this.receivers.tellNewWorker(id, 'permissions.onAdded', [added]);
    this.receivers.reloadPages(id);
  }

  attachMenus(menus: ExtensionMenus): void {
    this.menus = menus;
  }

  attachPrivacy(host: PrivacyServicesHost): void {
    this.privacy.attach(host);
  }

  privacyChanged(service: PrivacyService): void {
    this.privacy.changed(service);
  }

  attachNetRequest(rules: NetRequestRules): void {
    this.netRequest = rules;
  }

  attachBrowserApis(host: BrowserApiHost): void {
    this.browserApis = new ExtensionBrowserApis(host, (permission, name, args) => {
      for (const id of this.grants.holders(permission)) this.receivers.deliver(id, name, args);
    });
    this.browserApis.sessionsChanged();
    this.browserApis.readingListChanged();
  }

  sessionsChanged(): void {
    this.browserApis?.sessionsChanged();
  }

  readingListChanged(): void {
    this.browserApis?.readingListChanged();
  }

  dispatchInstalled(extensionId: string, details: unknown): void {
    this.receivers.tellNewWorker(extensionId, 'runtime.onInstalled', [details]);
  }

  forgetUserScripts(extensionId: string): void {
    this.scripts.forget(extensionId);
  }

  isSilentAuth(contents: WebContents): boolean {
    return this.silentAuth.owns(contents);
  }

  invoked(extensionId: string, contents: WebContents | null): void {
    this.captures.invoked(extensionId, contents);
  }

  tabsChanged(windowId: number, contents: WebContents | null): void {
    this.groups.changed(windowId);
    if (contents?.session === this.session) this.tabEvents.activated(windowId, contents);
  }

  windowCreated(state: ExtensionWindowState): void {
    this.receivers.emit('windows.onCreated', [chromeWindow(state)]);
  }

  windowFocusChanged(id: number): void {
    this.receivers.emit('windows.onFocusChanged', [id]);
  }

  windowRemoved(id: number): void {
    this.tabEvents.windowRemoved(id);
    this.groups.windowRemoved(id);
    this.receivers.emit('windows.onRemoved', [id]);
  }

  menuItems(contents: WebContents, params: ContextMenuParams): MenuItemConstructorOptions[] {
    if (contents.session !== this.session) return [];
    return this.session.extensions
      .getAllExtensions()
      .flatMap(({ id, name }) =>
        this.grants.has(id, 'contextMenus') ? this.menus.template(id, name, params, this.menuClick(id, contents)) : [],
      );
  }

  /** What an extension adds to the menu of its button, for the tab that is open. */
  buttonItems(id: string, contents: WebContents | null): MenuItemConstructorOptions[] {
    if (!this.grants.has(id, 'contextMenus') || (contents && contents.session !== this.session)) return [];
    return this.menus.buttonTemplate(id, this.menuClick(id, contents));
  }

  private menuClick(id: string, contents: WebContents | null): (info: MenuClickInfo) => void {
    return (info) => {
      this.invoked(id, contents);
      this.receivers.deliver(id, 'contextMenus.onClicked', [info, this.tabs.describeTab(contents, id)]);
    };
  }

  // Pages and the browser UI both call this, so a shortcut works wherever focus is.
  shortcut(input: Electron.Input, contents: WebContents | null): boolean {
    if (contents && contents.session !== this.session) return false;
    const command = commandFor(this.session, input);
    if (!command) return false;
    this.invoked(command.extensionId, contents);
    if (opensAction(command.name)) this.host.openAction(command.extensionId, contents);
    else {
      const tab = this.tabs.describeTab(contents, command.extensionId);
      this.receivers.deliver(command.extensionId, 'commands.onCommand', [command.name, tab]);
    }
    return true;
  }

  actionState(extensionId: string, tab: WebContents | null): ActionState | null {
    return this.actions.state(extensionId, tab);
  }

  actionClicked(extensionId: string, contents: WebContents | null): void {
    if (contents && contents.session !== this.session) return;
    this.invoked(extensionId, contents);
    this.receivers.deliver(extensionId, 'action.onClicked', [this.tabs.describeTab(contents, extensionId)]);
  }

  sidePanelUrl(extensionId: string, tab: WebContents | null): string | null {
    return this.grants.has(extensionId, 'sidePanel') ? this.sidePanels.panelUrl(extensionId, tab) : null;
  }

  toggleSidePanel(extensionId: string, windowId: number, tab: WebContents | null): void {
    if (this.sidePanelUrl(extensionId, tab)) this.sidePanels.toggle(extensionId, windowId, tab);
  }

  sidePanelTabSwitched(extensionId: string, windowId: number, tab: WebContents | null, url: string | null): void {
    this.sidePanels.tabSwitched(extensionId, windowId, tab, url);
  }

  omniboxInput(input: string, show: (list: AddressSuggestion[]) => void): boolean {
    return this.omnibox.input(input, show);
  }

  omniboxSubmit(input: string, newTab: boolean): boolean {
    return this.omnibox.submit(input, newTab);
  }

  omniboxCancel(): void {
    this.omnibox.cancel();
  }

  // shortcut: the extension loaded last wins, where Chrome picks the one installed last; differs only if both override.
  newTabOverride(): string | null {
    const extension = this.session.extensions
      .getAllExtensions()
      .findLast(
        ({ manifest }) =>
          typeof (manifest as { chrome_url_overrides?: { newtab?: unknown } }).chrome_url_overrides?.newtab ===
          'string',
      );
    if (!extension) return null;
    const page = (extension.manifest as { chrome_url_overrides: { newtab: string } }).chrome_url_overrides.newtab;
    return new URL(page, extension.url).href;
  }
}
