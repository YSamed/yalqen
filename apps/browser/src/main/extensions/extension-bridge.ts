import {
  app,
  ipcMain,
  type ContextMenuParams,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type OnBeforeRequestListenerDetails,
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
import { ExtensionMenus } from './extension-menus.js';
import { ExtensionNativePorts } from './extension-native-ports.js';
import { frameList } from './extension-navigation.js';
import { ExtensionNotifications } from './extension-notifications.js';
import { ExtensionOmnibox } from './extension-omnibox.js';
import { ExtensionPrivacy, type PrivacyServicesHost } from './extension-privacy.js';
import { ExtensionReceivers } from './extension-receivers.js';
import { ExtensionSpeech } from './extension-speech.js';
import { ExtensionTabEvents } from './extension-tab-events.js';
import { ExtensionTabGroups } from './extension-tab-groups.js';
import { ExtensionTabs } from './extension-tabs.js';
import { ExtensionTabsApi } from './extension-tabs-api.js';
import { ExtensionWindowsApi } from './extension-windows-api.js';
import type { NativePortOwner } from './native-messaging.js';
import { NET_REQUEST_PERMISSIONS, type NetRequestRules, type NetRequestVerdict } from './net-request.js';
import { SidePanelApi } from './side-panel-api.js';
import { UserScriptApi } from './user-script-api.js';
import { ExtensionWebRequests } from './web-request.js';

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
    [ExtensionBridgeChannel.webRequest]: (id, { contents }, method, args) =>
      this.webRequests.call(id, contents, method, listOf(args)),
  };
  private readonly handled = new WeakSet<ServiceWorkerMain>();
  private readonly grants = new ExtensionGrants();
  private readonly menus = new ExtensionMenus();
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
  private readonly notifications: ExtensionNotifications;
  private readonly omnibox: ExtensionOmnibox;
  private readonly sidePanels: SidePanelApi;
  private readonly actions: ActionApi;
  private readonly silentAuth: SilentAuthFlows;
  private readonly debuggerApi: DebuggerApi;
  private readonly scripts: UserScriptApi;
  private readonly webRequests: ExtensionWebRequests;
  private netRequest: NetRequestRules | null = null;
  private browserApis: ExtensionBrowserApis | null = null;

  constructor(
    private readonly session: Session,
    private readonly host: ExtensionBridgeHost,
    preloadFile: string,
  ) {
    const { grants } = this;
    const receivers = new ExtensionReceivers(session);
    const tabs = new ExtensionTabs(host, grants, (windowId, name) => this.groups.groupId(windowId, name));
    const deliver = (id: string, name: ExtensionBridgeEvent, args: unknown[]) => receivers.deliver(id, name, args);
    const targetTab = (id: unknown, caller?: WebContents) => tabs.target(id, caller);
    const tabContents = (id: number) => tabs.byId(id);
    this.receivers = receivers;
    this.tabs = tabs;
    this.captures = new ExtensionCaptures(session, host, tabs, grants);
    this.library = new ExtensionLibraryApi(grants, receivers);
    this.privacy = new ExtensionPrivacy(session, grants, deliver);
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
    this.webRequests = new ExtensionWebRequests(session, grants, {
      tabId: (contents) => (host.isTab(contents) || host.viewType(contents) === 'TAB' ? contents.id : -1),
      windowId: (contents) => host.windowId(contents),
    });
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
      // A restricted extension runs from a copy that is rebuilt on load, which drops the files of its user scripts.
      this.scripts.restore(extension);
    });
    extensions.on('extension-unloaded', (_event, { id }) => {
      this.grants.remove(id);
      this.menus.call(id, 'removeAll', []);
      this.notifications.forget(id);
      this.sidePanels.forget(id);
      this.actions.forget(id);
      this.library.forget(id);
      this.silentAuth.cancel(id);
      this.nativePorts.forget(id);
      this.debuggerApi.forget(id);
      this.speech.forget(id);
      this.captures.forget(id);
      this.webRequests.forget(id);
    });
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

  attachPrivacy(host: PrivacyServicesHost): void {
    this.privacy.attach(host);
  }

  privacyChanged(service: PrivacyService): void {
    this.privacy.changed(service);
  }

  attachNetRequest(rules: NetRequestRules): void {
    this.netRequest = rules;
  }

  decideRequest(
    session: Session,
    details: OnBeforeRequestListenerDetails,
  ): NetRequestVerdict | null | Promise<NetRequestVerdict | null> {
    return this.netRequest?.decide(session, details) ?? this.webRequests.decide(session, details);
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
    this.receivers.dispatchInstalled(extensionId, details);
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
    return this.session.extensions.getAllExtensions().flatMap(({ id, name }) =>
      this.grants.has(id, 'contextMenus')
        ? this.menus.template(id, name, params, (info) => {
            this.invoked(id, contents);
            this.receivers.deliver(id, 'contextMenus.onClicked', [info, this.tabs.describeTab(contents, id)]);
          })
        : [],
    );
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

  opensSidePanelOnAction(extensionId: string): boolean {
    return this.sidePanels.opensOnAction(extensionId);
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
