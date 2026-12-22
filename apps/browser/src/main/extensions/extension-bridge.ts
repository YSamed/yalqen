import { randomUUID } from 'node:crypto';
import {
  app,
  ipcMain,
  webContents as allWebContents,
  webFrameMain,
  type ContextMenuParams,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type ServiceWorkerMain,
  type Session,
  type WebContents,
  type WebFrameMain,
} from 'electron';
import {
  authRedirectExtension,
  chromeWindow,
  extensionIdOf,
  ExtensionBridgeChannel,
  extensionTabUrl,
  type ExtensionBridgeEvent,
  type ExtensionWindowState,
  type ExtensionWindows,
  fragmentOnly,
  shortcutMatches,
  suggestedShortcut,
  urlMatchesPattern,
} from '../../shared/extension-bridge.js';
import { objectOf, listOf } from '../../shared/untyped.js';
import { cookieUrl } from '../privacy/site-data.js';
import {
  callCookies,
  chromeCookieChange,
  extensionGrant,
  hostPermitted,
  type ExtensionGrant,
} from './extension-cookies.js';
import { ExtensionMenus } from './extension-menus.js';
import { optionsPage, type Manifest } from './extension-manifest.js';
import { ExtensionLibrary, suggestedFilename, type LibraryNamespace, type LibraryStores } from './extension-library.js';
import { CHOOSE_NAME_TIMEOUT_MS } from '../library/download-manager.js';
import type { DownloadEntry } from '../library/downloads.js';
import { SidePanelApi } from './side-panel-api.js';
import { ActionApi, type ActionState } from './action-api.js';
import { SilentAuthFlows } from './auth-flow.js';
import { NET_REQUEST_PERMISSIONS, type NetRequestRules } from './net-request.js';
import type { PopupWindowOptions } from './extension-windows.js';
import { ExtensionTabGroups } from './extension-tab-groups.js';
import { ExtensionNotifications } from './extension-notifications.js';
import { ExtensionOmnibox } from './extension-omnibox.js';
import type { AddressSuggestion } from '../../shared/command-bar-types.js';
import { debuggableUrl } from './debugger-policy.js';
import { DebuggerApi } from './debugger-api.js';
import { findNativeHost, NativeMessaging, type NativePortOwner } from './native-messaging.js';
import { ExtensionBrowserApis, pageMhtml, type BrowserApiHost } from './browser-apis.js';
import { ExtensionSpeech } from './extension-speech.js';
import { isPrivacyService, type LevelOfControl, type PrivacyService } from '../../shared/privacy-services.js';
import { UserScriptApi } from './user-script-api.js';

function pageOrigin(url: string): string {
  return URL.canParse(url) ? new URL(url).origin : url;
}

// Chrome numbers the main frame 0 and other frames by frame tree node id, like scripting.executeScript does.
const frameIdOf = (frame: WebFrameMain | null | undefined) => (frame?.parent ? frame.frameTreeNodeId : 0);
const framePosition = (frame: WebFrameMain) => ({
  frameId: frameIdOf(frame),
  parentFrameId: frame.parent ? frameIdOf(frame.parent) : -1,
});

const ACTION_COMMANDS = new Set(['_execute_action', '_execute_browser_action', '_execute_page_action']);

interface ExtensionTabControl {
  index: number;
  pinned: boolean;
  muted: boolean;
  activate(): void;
  move(index: number): void;
  duplicate(): WebContents | null;
  discard(): boolean;
  setPinned(pinned: boolean): void;
  setMuted(muted: boolean): void;
  group: string | null;
  setGroup(name: string | null): boolean;
}

interface ExtensionGroupControl {
  list(): { name: string; collapsed: boolean }[];
  newName(base: string): string;
  rename(name: string, next: string): boolean;
  setCollapsed(name: string, collapsed: boolean): void;
}

export interface ExtensionBridgeHost {
  open(url: string | null, active: boolean): WebContents | null;
  close(contents: WebContents): boolean;
  isTab(contents: WebContents): boolean;
  viewType(contents: WebContents): 'TAB' | 'POPUP' | 'SIDE_PANEL' | null;
  openPopupWindow(url: string, options: PopupWindowOptions): ExtensionWindowState;
  focusWindow(id: number): boolean;
  removeWindow(id: number): boolean;
  windowId(contents: WebContents): number;
  isActive(contents: WebContents): boolean;
  tabControl?(contents: WebContents): ExtensionTabControl | null;
  groupControl?(windowId: number): ExtensionGroupControl | null;
  windows(): ExtensionWindowState[];
  openAction(extensionId: string, contents: WebContents | null): void;
  openActionPopup(
    windowId: number | null,
    popupUrl: (activeTab: WebContents | null) => string | null,
  ): 'opened' | 'no-window' | 'no-popup';
  openSidePanel(extensionId: string, url: string, windowId: number | null): WebContents | null;
  closeSidePanel(extensionId: string, windowId: number | null): void;
  sidePanelOpen(extensionId: string, windowId: number): boolean;
  refreshSidePanel(windowId: number): void;
}

/** Who calls an API: a page of the extension or its worker. */
interface Caller {
  contents?: WebContents;
  worker?: ServiceWorkerMain;
  nativeOwner(): NativePortOwner;
}

type Handler = (extensionId: string, caller: Caller, ...args: unknown[]) => unknown;

interface Receiver {
  extensionId(): string | null;
  send(name: ExtensionBridgeEvent, args: unknown[]): void;
}

export interface PrivacyServicesHost {
  get(extensionId: string, service: PrivacyService): { value: boolean; levelOfControl: LevelOfControl };
  set(extensionId: string, service: PrivacyService, value: boolean | null): void;
  /** The WebRTC IP handling policy pages run with now: Yalqen's proxy setting decides it, extensions only read it. */
  webRtcPolicy?(): string;
}

export class ExtensionBridge {
  // What each loaded extension may do. Electron copies the whole manifest on every read, and every tab, cookie and
  // navigation event asks this for every extension.
  private readonly grants = new Map<string, ExtensionGrant>();
  private readonly handlers: Record<string, Handler> = {
    [ExtensionBridgeChannel.createTab]: (id, { worker }, properties) => this.create(id, properties, worker),
    [ExtensionBridgeChannel.removeTabs]: (_id, _caller, ids) => this.remove(ids),
    [ExtensionBridgeChannel.currentTab]: (id, { contents }) =>
      contents && this.host.isTab(contents) ? this.tab(contents, id) : undefined,
    [ExtensionBridgeChannel.cookies]: (id, _caller, method, details) =>
      callCookies(this.session.cookies, this.grant(id), method, details),
    [ExtensionBridgeChannel.windows]: (_id, { contents }) => this.windows(contents),
    [ExtensionBridgeChannel.contextMenus]: (id, _caller, method, args) => this.contextMenus(id, method, args),
    [ExtensionBridgeChannel.notifications]: (id, _caller, method, args) => this.notifications.call(id, method, args),
    [ExtensionBridgeChannel.library]: (id, _caller, namespace, method, args) =>
      this.callLibrary(id, namespace, method, args),
    [ExtensionBridgeChannel.sidePanel]: (id, _caller, method, args) => this.sidePanel(id, method, args),
    [ExtensionBridgeChannel.action]: (id, _caller, method, args) => this.action(id, method, args),
    [ExtensionBridgeChannel.webAuthFlow]: (id, { worker }, details) => this.webAuthFlow(id, details, worker),
    [ExtensionBridgeChannel.netRequest]: (id, _caller, method, args) => this.callNetRequest(id, method, args),
    [ExtensionBridgeChannel.queryTabs]: (id, { contents }, query) => this.queryTabs(id, query, contents),
    [ExtensionBridgeChannel.windowCall]: (id, { worker }, method, args) => this.windowCall(id, method, args, worker),
    [ExtensionBridgeChannel.contexts]: (id, _caller, filter) => this.contexts(id, filter),
    [ExtensionBridgeChannel.frames]: (id, _caller, tabId) => this.frameList(id, tabId),
    [ExtensionBridgeChannel.omnibox]: (id, _caller, method, args) => this.omnibox.call(id, method, args),
    [ExtensionBridgeChannel.debuggerCall]: (id, { contents, worker }, method, args) =>
      this.debuggerApi.call(id, method, args, contents, worker),
    [ExtensionBridgeChannel.userScripts]: (id, _caller, method, args) => this.scripts.call(id, method, args),
    [ExtensionBridgeChannel.tabCall]: (id, { contents, worker }, method, args) =>
      this.tabCall(id, method, args, contents, worker),
    [ExtensionBridgeChannel.nativeMessaging]: (id, { nativeOwner }, method, args) =>
      this.nativeMessaging(id, nativeOwner(), method, args),
    [ExtensionBridgeChannel.browserCall]: (id, { contents }, namespace, method, args) =>
      this.browserCall(id, namespace, method, args, contents),
  };
  private readonly workers = new Map<number, Receiver>();
  private readonly handled = new WeakSet<ServiceWorkerMain>();
  private readonly frames = new Map<WebContents, Receiver>();
  private readonly keepAlive = new Map<number, () => void>();
  private readonly watched = new Set<WebContents>();
  private readonly menus = new ExtensionMenus();
  private readonly notifications: ExtensionNotifications;
  private readonly omnibox: ExtensionOmnibox;
  private readonly groups: ExtensionTabGroups;
  private library: ExtensionLibrary | null = null;
  private netRequest: NetRequestRules | null = null;
  private readonly historyListeners = new Set<string>();
  private readonly filenameListeners = new Set<string>();
  private readonly filenameRequests = new Map<
    string,
    { waiting: Set<string>; settle: (name: string | null) => void }
  >();
  private readonly sidePanels: SidePanelApi;
  private readonly actions: ActionApi;
  private readonly silentAuth: SilentAuthFlows;
  private readonly nativeHosts = new NativeMessaging((name, extensionId) =>
    findNativeHost(name, extensionId, app.getPath('userData')),
  );
  private readonly nativeOwners = new WeakSet<WebContents>();
  private readonly activeTabs = new Map<number, number>();
  private readonly debuggerApi: DebuggerApi;
  private readonly scripts: UserScriptApi;
  private readonly announcedTabs = new WeakSet<WebContents>();
  private browserApis: ExtensionBrowserApis | null = null;
  private privacyHost: PrivacyServicesHost | null = null;
  private readonly speech = new ExtensionSpeech((extensionId, requestId, event) =>
    this.sendTo(extensionId, 'tts.onUtteranceEvent', [requestId, event]),
  );
  private readonly invokedTabs = new Map<string, Map<number, string>>();

  constructor(
    private readonly session: Session,
    private readonly host: ExtensionBridgeHost,
    preloadFile: string,
  ) {
    const deliver = (id: string, name: ExtensionBridgeEvent, args: unknown[]) => this.deliver(id, name, args);
    this.scripts = new UserScriptApi(session);
    this.debuggerApi = new DebuggerApi({
      tabs: () => this.tabs(),
      targetTab: (id, caller) => this.targetTab(id, caller),
      checkPermission: (id) => this.permitted(id, 'debugger'),
      sendTo: (id, name, args) => this.sendTo(id, name, args),
    });
    this.omnibox = new ExtensionOmnibox(session, deliver);
    this.notifications = new ExtensionNotifications(session, deliver, (id) => this.permitted(id, 'notifications'));
    this.groups = new ExtensionTabGroups(host, {
      tabs: () => this.tabs(),
      targetTab: (id, caller) => this.targetTab(id, caller),
      currentWindow: (caller) => this.currentWindow(caller),
      checkPermission: (id) => this.permitted(id, 'tabGroups'),
      emit: (name, args) => this.emit(name, args, (id) => this.has(id, 'tabGroups')),
    });
    this.sidePanels = new SidePanelApi(session, host, deliver, (id) => this.tabContents(id));
    this.actions = new ActionApi(session, host, (id) => this.tabContents(id));
    this.silentAuth = new SilentAuthFlows(session);
    for (const type of ['service-worker', 'frame'] as const) {
      session.registerPreloadScript({ type, filePath: preloadFile, matches: ['chrome-extension://*/*'] });
    }
    session.serviceWorkers.on('running-status-changed', ({ versionId, runningStatus }) => {
      if (runningStatus === 'stopped') {
        this.workers.delete(versionId);
        this.nativeHosts.disconnectWhere((_id, key) => key === `worker:${versionId}`);
      } else if (!this.workers.has(versionId)) this.attachWorker(versionId);
    });
    for (const [channel, handler] of Object.entries(this.handlers))
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        const caller = { contents: event.sender, nativeOwner: () => this.frameOwner(event) };
        return this.call(handler, this.frameExtension(event), caller, args);
      });
    ipcMain.on(ExtensionBridgeChannel.subscribe, (event) => {
      const contents = event.sender;
      if (contents.session !== session || event.senderFrame !== contents.mainFrame || this.frames.has(contents)) return;
      this.frames.set(contents, {
        extensionId: () => (contents.isDestroyed() ? null : extensionIdOf(contents.getURL())),
        send: (name, args) => {
          if (!contents.isDestroyed()) contents.send(ExtensionBridgeChannel.event, name, args);
        },
      });
      contents.once('destroyed', () => this.frames.delete(contents));
    });
    app.on('web-contents-created', (_event, contents) => this.watch(contents));
    for (const { id, manifest } of session.extensions.getAllExtensions()) this.grants.set(id, extensionGrant(manifest));
    session.extensions.on('extension-loaded', (_event, extension) => {
      this.grants.set(extension.id, extensionGrant(extension.manifest));
      // A restricted extension runs from a copy that is rebuilt on load, which drops the files of its user scripts.
      this.scripts.restore(extension);
    });
    session.extensions.on('extension-unloaded', (_event, { id }) => {
      this.grants.delete(id);
      this.menus.call(id, 'removeAll', []);
      this.notifications.forget(id);
      this.sidePanels.forget(id);
      this.actions.forget(id);
      this.historyListeners.delete(id);
      this.filenameListeners.delete(id);
      for (const request of this.filenameRequests.values())
        if (request.waiting.delete(id) && request.waiting.size === 0) request.settle(null);
      this.silentAuth.cancel(id);
      this.nativeHosts.disconnectWhere((extensionId) => extensionId === id);
      this.debuggerApi.forget(id);
      this.speech.forget(id);
      this.invokedTabs.delete(id);
    });
    session.cookies.on('changed', (_event, cookie, cause, removed) => {
      const change = chromeCookieChange(cookie, cause, removed);
      if (!change) return;
      const url = cookieUrl(cookie);
      this.emit(
        'cookies.onChanged',
        [change],
        (id) => this.has(id, 'cookies') && hostPermitted(this.grant(id).hosts, url),
      );
    });
  }

  isSilentAuth(contents: WebContents): boolean {
    return this.silentAuth.owns(contents);
  }

  attachLibrary(stores: LibraryStores): void {
    this.library = new ExtensionLibrary(stores, {
      wants: (permission) => this.extensionsWith(permission).length > 0,
      emit: (permission, name, args) => {
        for (const id of this.extensionsWith(permission))
          if (permission !== 'history' || this.historyListeners.has(id)) this.deliver(id, name, args);
          else this.sendTo(id, name, args);
      },
    });
  }

  attachPrivacy(host: PrivacyServicesHost): void {
    this.privacyHost = host;
  }

  privacyChanged(service: PrivacyService): void {
    const host = this.privacyHost;
    if (!host) return;
    for (const id of this.grants.keys())
      if (this.mayUsePrivacy(id)) this.deliver(id, 'privacy.onChange', [service, host.get(id, service)]);
  }

  attachBrowserApis(host: BrowserApiHost): void {
    this.browserApis = new ExtensionBrowserApis(host, (permission, name, args) => {
      for (const id of this.extensionsWith(permission)) this.deliver(id, name, args);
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

  // Chrome's activeTab: the user invoked the extension on this page, until the tab leaves the page's origin.
  invoked(extensionId: string, contents: WebContents | null): void {
    if (!contents || contents.isDestroyed() || contents.session !== this.session || !this.host.isTab(contents)) return;
    const tabs = this.invokedTabs.get(extensionId) ?? new Map<number, string>();
    tabs.set(contents.id, pageOrigin(contents.getURL()));
    this.invokedTabs.set(extensionId, tabs);
  }

  private wasInvoked(extensionId: string, contents: WebContents): boolean {
    const origin = this.invokedTabs.get(extensionId)?.get(contents.id);
    return origin !== undefined && origin === pageOrigin(contents.getURL());
  }

  attachNetRequest(rules: NetRequestRules): void {
    this.netRequest = rules;
  }

  chooseDownloadName(entry: DownloadEntry): Promise<string | null> | null {
    const waiting = new Set([...this.filenameListeners].filter((id) => this.has(id, 'downloads')));
    if (!this.library || waiting.size === 0) return null;
    const item = this.library.pendingDownload(entry);
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(null), CHOOSE_NAME_TIMEOUT_MS);
      const settle = (name: string | null) => {
        clearTimeout(timer);
        this.filenameRequests.delete(requestId);
        resolve(name);
      };
      this.filenameRequests.set(requestId, { waiting, settle });
      for (const id of waiting) this.deliver(id, 'downloads.onDeterminingFilename', [item, requestId]);
    });
  }

  private suggestFilename(extensionId: string, requestId: unknown, suggestion: unknown): void {
    const request = typeof requestId === 'string' ? this.filenameRequests.get(requestId) : undefined;
    if (!request?.waiting.delete(extensionId)) return;
    const name = suggestedFilename(suggestion);
    if (name || request.waiting.size === 0) request.settle(name);
  }

  tabsChanged(windowId: number, contents: WebContents | null): void {
    this.groups.changed(windowId);
    if (!contents || contents.session !== this.session || this.activeTabs.get(windowId) === contents.id) return;
    this.activeTabs.set(windowId, contents.id);
    this.emit('tabs.onActivated', [{ tabId: contents.id, windowId }]);
  }

  windowCreated(state: ExtensionWindowState): void {
    this.emit('windows.onCreated', [chromeWindow(state)]);
  }

  windowFocusChanged(id: number): void {
    this.emit('windows.onFocusChanged', [id]);
  }

  windowRemoved(id: number): void {
    this.activeTabs.delete(id);
    this.groups.windowRemoved(id);
    this.emit('windows.onRemoved', [id]);
  }

  menuItems(contents: WebContents, params: ContextMenuParams): MenuItemConstructorOptions[] {
    if (contents.session !== this.session) return [];
    return this.session.extensions.getAllExtensions().flatMap(({ id, name }) =>
      this.has(id, 'contextMenus')
        ? this.menus.template(id, name, params, (info) => {
            this.invoked(id, contents);
            this.deliver(id, 'contextMenus.onClicked', [
              info,
              this.host.isTab(contents) ? this.tab(contents, id) : undefined,
            ]);
          })
        : [],
    );
  }

  private permitted(extensionId: string, permission: string): void {
    if (!this.has(extensionId, permission)) throw new Error(`Missing ${permission} permission`);
  }

  sidePanelUrl(extensionId: string, tab: WebContents | null): string | null {
    return this.has(extensionId, 'sidePanel') ? this.sidePanels.panelUrl(extensionId, tab) : null;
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

  actionState(extensionId: string, tab: WebContents | null): ActionState | null {
    return this.actions.state(extensionId, tab);
  }

  actionClicked(extensionId: string, contents: WebContents | null): void {
    if (contents && contents.session !== this.session) return;
    this.invoked(extensionId, contents);
    const tab = contents && this.host.isTab(contents) ? this.tab(contents, extensionId) : undefined;
    this.deliver(extensionId, 'action.onClicked', [tab]);
  }

  private action(extensionId: string, method: unknown, args: unknown): unknown {
    if (typeof method !== 'string') throw new Error('Unsupported action method');
    return this.actions.call(extensionId, method, listOf(args));
  }

  private async webAuthFlow(extensionId: string, details: unknown, worker?: ServiceWorkerMain): Promise<string> {
    this.permitted(extensionId, 'identity');
    const task = worker && !worker.isDestroyed() ? worker.startTask() : null;
    try {
      return await this.silentAuth.launch(extensionId, details);
    } finally {
      task?.end();
    }
  }

  private sidePanel(extensionId: string, method: unknown, args: unknown): unknown {
    this.permitted(extensionId, 'sidePanel');
    if (typeof method !== 'string') throw new Error('Unsupported sidePanel method');
    return this.sidePanels.call(extensionId, method, listOf(args));
  }

  private callNetRequest(extensionId: string, method: unknown, args: unknown): Promise<unknown> {
    if (!NET_REQUEST_PERMISSIONS.some((permission) => this.has(extensionId, permission)))
      throw new Error('Missing declarativeNetRequest permission');
    if (!this.netRequest || typeof method !== 'string') throw new Error('Unsupported declarativeNetRequest method');
    return this.netRequest.call(extensionId, method, listOf(args));
  }

  private callLibrary(extensionId: string, namespace: unknown, method: unknown, args: unknown): unknown {
    if (namespace !== 'history' && namespace !== 'bookmarks' && namespace !== 'downloads')
      throw new Error('Unknown extension API');
    this.permitted(extensionId, namespace);
    if (!this.library || typeof method !== 'string') throw new Error(`Unsupported ${namespace} method`);
    // shortcut: a sleeping worker wakes for history events only once it has run since launch and registered a listener, persist them like Chrome's lazy listeners if that bites.
    if (namespace === 'history' && method === 'listen') {
      this.historyListeners.add(extensionId);
      return undefined;
    }
    // shortcut: an extension that listens in both a page and its worker counts only its first answer, merge them if an extension needs that.
    if (namespace === 'downloads' && method === 'listen') {
      this.filenameListeners.add(extensionId);
      return undefined;
    }
    if (namespace === 'downloads' && method === 'suggest') {
      const [requestId, suggestion] = listOf(args);
      this.suggestFilename(extensionId, requestId, suggestion);
      return undefined;
    }
    return this.library.call(namespace as LibraryNamespace, method, listOf(args), this.grant(extensionId).permissions);
  }

  private contextMenus(extensionId: string, method: unknown, args: unknown): void {
    this.permitted(extensionId, 'contextMenus');
    this.menus.call(extensionId, method, listOf(args));
  }

  // Pages and the browser UI both call this, so a shortcut works wherever focus is.
  shortcut(input: Electron.Input, contents: WebContents | null): boolean {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return false;
    if (!input.control && !input.meta && !input.alt) return false;
    if (contents && contents.session !== this.session) return false;
    const command = this.command(input);
    if (!command) return false;
    this.invoked(command.extensionId, contents);
    if (ACTION_COMMANDS.has(command.name)) {
      this.host.openAction(command.extensionId, contents);
      return true;
    }
    const tab = contents && this.host.isTab(contents) ? this.tab(contents, command.extensionId) : undefined;
    this.deliver(command.extensionId, 'commands.onCommand', [command.name, tab]);
    return true;
  }

  dispatchInstalled(extensionId: string, details: unknown, attempt = 0): void {
    const extension = this.session.extensions.getExtension(extensionId);
    if (!extension) return;
    this.session.serviceWorkers.startWorkerForScope(extension.url).then(
      (worker) => {
        if (!worker.isDestroyed()) worker.send(ExtensionBridgeChannel.event, 'runtime.onInstalled', [details]);
      },
      () => {
        // The worker registers a moment after the extension loads.
        if (attempt < 10) setTimeout(() => this.dispatchInstalled(extensionId, details, attempt + 1), 500);
      },
    );
  }

  // A sleeping MV3 worker has no receiver, so start it before handing over a user action.
  private deliver(extensionId: string, name: ExtensionBridgeEvent, args: unknown[]): void {
    for (const receiver of this.frames.values()) if (receiver.extensionId() === extensionId) receiver.send(name, args);
    const extension = this.session.extensions.getExtension(extensionId);
    const background = (extension?.manifest as { background?: { service_worker?: unknown } } | undefined)?.background;
    if (!extension || typeof background?.service_worker !== 'string') return;
    this.session.serviceWorkers.startWorkerForScope(extension.url).then(
      (worker) => {
        if (!worker.isDestroyed()) worker.send(ExtensionBridgeChannel.event, name, args);
      },
      (error: unknown) => console.error(error),
    );
  }

  // shortcut: fires only while a Yalqen window has focus (no "global" commands).
  private command(input: Electron.Input): { extensionId: string; name: string } | null {
    for (const { id, manifest } of this.session.extensions.getAllExtensions()) {
      const commands = (manifest as { commands?: Record<string, { suggested_key?: unknown }> }).commands ?? {};
      for (const [name, { suggested_key }] of Object.entries(commands)) {
        if (name.startsWith('_execute_') && !ACTION_COMMANDS.has(name)) continue;
        if (shortcutMatches(suggestedShortcut(suggested_key, process.platform), input, process.platform))
          return { extensionId: id, name };
      }
    }
    return null;
  }

  private windows(contents?: WebContents): ExtensionWindows {
    return {
      currentId: contents ? this.host.windowId(contents) : null,
      windows: this.host.windows().map(chromeWindow),
    };
  }

  private emit(name: ExtensionBridgeEvent, args: unknown[], wanted = (_extensionId: string) => true): void {
    for (const receiver of this.receivers()) {
      const extensionId = receiver.extensionId();
      if (extensionId && wanted(extensionId)) receiver.send(name, args);
    }
  }

  private grant(extensionId: string): ExtensionGrant {
    return this.grants.get(extensionId) ?? { permissions: [], hosts: [] };
  }

  private has(extensionId: string, permission: string): boolean {
    return this.grant(extensionId).permissions.includes(permission);
  }

  private extensionsWith(permission: string): string[] {
    return [...this.grants.keys()].filter((id) => this.has(id, permission));
  }

  private call(handler: Handler, extensionId: string, caller: Caller, args: unknown[]): unknown {
    if (!this.grants.has(extensionId)) throw new Error('Unknown extension');
    return handler(extensionId, caller, ...args);
  }

  private attachWorker(versionId: number): void {
    const worker = this.session.serviceWorkers.getWorkerFromVersionID(versionId);
    const extensionId = worker ? extensionIdOf(worker.scope) : null;
    if (!worker || !extensionId) return;
    this.workers.set(versionId, {
      extensionId: () => extensionId,
      send: (name, args) => {
        if (!worker.isDestroyed()) worker.send(ExtensionBridgeChannel.event, name, args);
      },
    });
    if (this.handled.has(worker)) return;
    this.handled.add(worker);
    const nativeOwner: NativePortOwner = {
      key: `worker:${versionId}`,
      message: (portId, message) => {
        if (!worker.isDestroyed())
          worker.send(ExtensionBridgeChannel.event, 'runtime.nativeMessage', [portId, message]);
      },
      disconnect: (portId, error) => {
        if (!worker.isDestroyed())
          worker.send(ExtensionBridgeChannel.event, 'runtime.nativeDisconnect', [portId, error]);
      },
      // Chrome keeps a worker alive while it holds a native port.
      hold: () => (worker.isDestroyed() ? () => {} : worker.startTask().end),
    };
    const caller = { worker, nativeOwner: () => nativeOwner };
    for (const [channel, handler] of Object.entries(this.handlers))
      worker.ipc.handle(channel, (_event, ...args: unknown[]) => this.call(handler, extensionId, caller, args));
  }

  private frameOwner(event: IpcMainInvokeEvent): NativePortOwner {
    const contents = event.sender;
    const frame = event.senderFrame;
    const key = `contents:${contents.id}`;
    if (!this.nativeOwners.has(contents)) {
      this.nativeOwners.add(contents);
      const drop = () => this.nativeHosts.disconnectWhere((_id, owner) => owner === key);
      contents.once('destroyed', drop);
      contents.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) drop();
      });
    }
    const send = (name: ExtensionBridgeEvent, args: unknown[]) => {
      if (frame && !frame.isDestroyed()) frame.send(ExtensionBridgeChannel.event, name, args);
    };
    return {
      key,
      message: (portId, message) => send('runtime.nativeMessage', [portId, message]),
      disconnect: (portId, error) => send('runtime.nativeDisconnect', [portId, error]),
    };
  }

  private nativeMessaging(extensionId: string, owner: NativePortOwner, method: unknown, args: unknown): unknown {
    this.permitted(extensionId, 'nativeMessaging');
    const [first, second] = listOf(args);
    if (method === 'connect' && typeof first === 'string') return this.nativeHosts.connect(extensionId, first, owner);
    if (method === 'post' && typeof first === 'number') return this.nativeHosts.post(first, second, owner.key);
    if (method === 'disconnect' && typeof first === 'number') return this.nativeHosts.disconnect(first, owner.key);
    if (method === 'send' && typeof first === 'string') return this.nativeHosts.sendOnce(extensionId, first, second);
    throw new Error(`Unknown native messaging call: ${String(method)}`);
  }

  private frameExtension(event: IpcMainInvokeEvent): string {
    const extensionId = event.sender.session === this.session ? extensionIdOf(event.senderFrame?.url ?? '') : null;
    if (!extensionId) throw new Error('Only extension pages can use this API');
    return extensionId;
  }

  private create(extensionId: string, properties: unknown, worker?: ServiceWorkerMain): unknown {
    const { url, active } = objectOf(properties);
    const contents = this.host.open(extensionTabUrl(url, extensionId), active !== false);
    if (!contents) throw new Error('No browser window to open the tab in');
    if (worker && !worker.isDestroyed()) this.keepAlive.set(contents.id, worker.startTask().end);
    return this.tab(contents, extensionId);
  }

  private remove(ids: unknown): void {
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const contents = typeof id === 'number' ? this.tabContents(id) : null;
      if (!contents || !this.host.close(contents)) throw new Error(`No tab with id: ${String(id)}`);
    }
  }

  private tabs(): WebContents[] {
    return [...this.watched].filter((contents) => !contents.isDestroyed() && this.host.isTab(contents));
  }

  private tabContents(id: number): WebContents | null {
    return this.tabs().find((contents) => contents.id === id) ?? null;
  }

  private activeTab(window: number | undefined): WebContents {
    const active = this.tabs().find(
      (contents) => this.host.windowId(contents) === window && this.host.isActive(contents),
    );
    if (!active) throw new Error('No active tab.');
    return active;
  }

  private watch(contents: WebContents): void {
    if (contents.session !== this.session) return;
    this.watched.add(contents);
    const isTab = () => !contents.isDestroyed() && this.host.isTab(contents);
    let lastWindow = -1;
    const updated = (change: Record<string, unknown>, only?: string) => {
      if (!isTab()) return;
      lastWindow = this.host.windowId(contents);
      // shortcut: a tab is announced at its first navigation, since Yalqen attaches it after the contents exist.
      if (!this.announcedTabs.has(contents)) {
        this.announcedTabs.add(contents);
        for (const receiver of this.receivers()) {
          const extensionId = receiver.extensionId();
          if (extensionId) receiver.send('tabs.onCreated', [this.tab(contents, extensionId)]);
        }
      }
      this.broadcast(
        'tabs.onUpdated',
        contents,
        change,
        only ?? authRedirectExtension(String(change.url ?? '')) ?? undefined,
      );
    };
    contents.on('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) updated({ status: 'loading', url });
    });
    contents.on('did-redirect-navigation', ({ url, isMainFrame }) => {
      if (isMainFrame) updated({ url });
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) updated({ url });
    });
    contents.on('did-stop-loading', () => updated({ status: 'complete' }));
    contents.on('before-input-event', (event, input) => {
      if (isTab() && this.shortcut(input, contents)) event.preventDefault();
    });
    const navigation = (
      name: ExtensionBridgeEvent,
      frame: WebFrameMain | null | undefined,
      details: Record<string, unknown> = {},
    ) => {
      if (isTab() && frame && !frame.isDestroyed()) this.navigation(name, contents, frame, details);
    };
    const frameOf = (isMainFrame: boolean, processId: number, routingId: number) =>
      isMainFrame ? contents.mainFrame : webFrameMain.fromId(processId, routingId);
    const committed = { transitionType: 'link', transitionQualifiers: [] };
    contents.on('did-start-navigation', ({ url, isMainFrame, isSameDocument, frame }) => {
      if (!isSameDocument)
        navigation('webNavigation.onBeforeNavigate', isMainFrame ? contents.mainFrame : frame, { url });
    });
    const lastUrls = new Map<number, string>();
    contents.on('did-frame-navigate', (_event, url, _code, _status, isMainFrame, processId, routingId) => {
      const frame = frameOf(isMainFrame, processId, routingId);
      lastUrls.set(frameIdOf(frame), url);
      navigation('webNavigation.onCommitted', frame, { url, ...committed });
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame, processId, routingId) => {
      const frame = frameOf(isMainFrame, processId, routingId);
      const key = frameIdOf(frame);
      const name = fragmentOnly(lastUrls.get(key), url)
        ? 'webNavigation.onReferenceFragmentUpdated'
        : 'webNavigation.onHistoryStateUpdated';
      lastUrls.set(key, url);
      navigation(name, frame, { url, ...committed });
    });
    contents.on('dom-ready', () => navigation('webNavigation.onDOMContentLoaded', contents.mainFrame));
    // shortcut: a subframe whose frame object is replaced mid-load (process swap) may miss onDOMContentLoaded.
    contents.on('frame-created', (_event, { frame }) => {
      if (frame?.parent) frame.on('dom-ready', () => navigation('webNavigation.onDOMContentLoaded', frame));
    });
    contents.on('did-frame-finish-load', (_event, isMainFrame, processId, routingId) =>
      navigation('webNavigation.onCompleted', frameOf(isMainFrame, processId, routingId)),
    );
    contents.on('did-fail-load', (_event, _code, error, url, isMainFrame, processId, routingId) =>
      navigation('webNavigation.onErrorOccurred', frameOf(isMainFrame, processId, routingId), { url, error }),
    );
    const catchAuthRedirect = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
      const extensionId = event.isMainFrame ? authRedirectExtension(event.url) : null;
      if (!extensionId || !isTab()) return;
      event.preventDefault();
      updated({ url: event.url }, extensionId);
    };
    contents.on('will-navigate', catchAuthRedirect);
    contents.on('will-redirect', catchAuthRedirect);
    contents.once('destroyed', () => {
      this.watched.delete(contents);
      this.keepAlive.get(contents.id)?.();
      this.keepAlive.delete(contents.id);
      this.actions.dropTab(contents.id);
      this.sidePanels.dropTab(contents.id);
      if (lastWindow === -1) return;
      this.emit('tabs.onRemoved', [contents.id, { windowId: lastWindow, isWindowClosing: false }]);
    });
  }

  private receivers(): Receiver[] {
    return [...this.workers.values(), ...this.frames.values()];
  }

  private broadcast(name: ExtensionBridgeEvent, contents: WebContents, change: Record<string, unknown>, only?: string) {
    for (const receiver of this.receivers()) {
      const extensionId = receiver.extensionId();
      if (!extensionId || (only && extensionId !== only)) continue;
      // The auth redirect belongs to the extension that asked for it, even without the tabs permission.
      const seesUrls = extensionId === only || this.seesUrls(extensionId);
      if (!seesUrls && !('status' in change)) continue;
      const visible = seesUrls ? change : { status: change.status };
      receiver.send(name, [contents.id, visible, this.tab(contents, extensionId)]);
    }
  }

  // Electron's own tabs.query also lists extension popups and side panels, so a popup asking for the active tab gets itself.
  private queryTabs(extensionId: string, raw: unknown, caller?: WebContents): Record<string, unknown>[] {
    const query = objectOf(raw);
    const lastFocused = this.currentWindow();
    const current = this.currentWindow(caller);
    const patterns = typeof query.url === 'string' ? [query.url] : Array.isArray(query.url) ? query.url : null;
    return this.tabs()
      .filter((contents) => {
        const windowId = this.host.windowId(contents);
        if (typeof query.active === 'boolean' && this.host.isActive(contents) !== query.active) return false;
        if (typeof query.highlighted === 'boolean' && this.host.isActive(contents) !== query.highlighted) return false;
        if (typeof query.currentWindow === 'boolean' && (windowId === current) !== query.currentWindow) return false;
        if (typeof query.lastFocusedWindow === 'boolean' && (windowId === lastFocused) !== query.lastFocusedWindow)
          return false;
        if (typeof query.windowId === 'number' && windowId !== (query.windowId === -2 ? current : query.windowId))
          return false;
        if (typeof query.audible === 'boolean' && contents.isCurrentlyAudible() !== query.audible) return false;
        if (typeof query.muted === 'boolean' && contents.isAudioMuted() !== query.muted) return false;
        if (typeof query.status === 'string' && (contents.isLoading() ? 'loading' : 'complete') !== query.status)
          return false;
        return (
          !patterns ||
          patterns.some((pattern) => typeof pattern === 'string' && urlMatchesPattern(pattern, contents.getURL()))
        );
      })
      .map((contents) => this.tab(contents, extensionId));
  }

  private windowCall(extensionId: string, method: unknown, raw: unknown, worker?: ServiceWorkerMain): unknown {
    const args = listOf(raw);
    const state = (id: unknown) => this.host.windows().find((window) => window.id === id);
    if (method === 'create') {
      const options = objectOf(args[0]);
      const url = Array.isArray(options.url) ? options.url[0] : options.url;
      if (options.type === 'popup' || options.type === 'panel') {
        const target = extensionTabUrl(url, extensionId);
        if (!target) throw new Error('A popup window needs a url');
        return { ...chromeWindow(this.host.openPopupWindow(target, options)), tabs: [] };
      }
      const tab = this.create(extensionId, { url, active: true }, worker) as { windowId: number };
      return { ...chromeWindow(state(tab.windowId) ?? { id: tab.windowId, focused: true }), tabs: [tab] };
    }
    const id = args[0];
    if (typeof id !== 'number' || !state(id)) throw new Error(`No window with id: ${String(id)}.`);
    if (method === 'update') {
      if ((args[1] as { focused?: unknown } | undefined)?.focused === true) this.host.focusWindow(id);
      return chromeWindow(state(id)!);
    }
    if (method === 'remove') {
      if (!this.host.removeWindow(id)) throw new Error('Only windows an extension opened can be closed.');
      return undefined;
    }
    throw new Error('Unsupported windows method');
  }

  // Electron's own runtime.getContexts hits a NOTREACHED for Yalqen's popup and panel views and leaves them out.
  private contexts(extensionId: string, raw: unknown): Record<string, unknown>[] {
    const filter = objectOf(raw);
    const list = (key: string) => (Array.isArray(filter[key]) ? (filter[key] as unknown[]) : null);
    const background = Object.values(this.session.serviceWorkers.getAllRunning()).some(
      ({ scope }) => scope === `chrome-extension://${extensionId}/`,
    )
      ? [
          {
            contextType: 'BACKGROUND',
            contextId: `${extensionId}-background`,
            tabId: -1,
            windowId: -1,
            frameId: -1,
            incognito: false,
          },
        ]
      : [];
    const documents = [...this.watched]
      .filter((contents) => !contents.isDestroyed() && extensionIdOf(contents.getURL()) === extensionId)
      .map((contents) => {
        const type = this.host.viewType(contents) ?? 'OFFSCREEN_DOCUMENT';
        const url = contents.getURL();
        return {
          contextType: type,
          contextId: `${extensionId}-${contents.id}`,
          tabId: type === 'TAB' ? contents.id : -1,
          windowId: type === 'OFFSCREEN_DOCUMENT' ? -1 : this.host.windowId(contents),
          frameId: 0,
          documentUrl: url,
          documentOrigin: new URL(url).origin,
          incognito: false,
        };
      });
    return [...background, ...documents].filter(
      (context) =>
        (list('contextTypes')?.includes(context.contextType) ?? true) &&
        (list('contextIds')?.includes(context.contextId) ?? true) &&
        (list('tabIds')?.includes(context.tabId) ?? true) &&
        (list('windowIds')?.includes(context.windowId) ?? true) &&
        (list('frameIds')?.includes(context.frameId) ?? true) &&
        (list('documentUrls')?.includes((context as { documentUrl?: string }).documentUrl) ?? true) &&
        (list('documentOrigins')?.includes((context as { documentOrigin?: string }).documentOrigin) ?? true) &&
        (typeof filter.incognito !== 'boolean' || filter.incognito === context.incognito),
    );
  }

  private frameList(extensionId: string, tabId: unknown): Record<string, unknown>[] | null {
    this.permitted(extensionId, 'webNavigation');
    const contents = typeof tabId === 'number' ? this.tabContents(tabId) : null;
    if (!contents) return null;
    return contents.mainFrame.framesInSubtree.map((frame) => ({
      ...framePosition(frame),
      processId: frame.osProcessId,
      url: frame.url,
      errorOccurred: false,
      frameType: frame.parent ? 'sub_frame' : 'outermost_frame',
      documentLifecycle: 'active',
    }));
  }

  private navigation(
    name: ExtensionBridgeEvent,
    contents: WebContents,
    frame: WebFrameMain,
    details: Record<string, unknown>,
  ): void {
    const event = {
      tabId: contents.id,
      url: frame.url,
      ...framePosition(frame),
      timeStamp: Date.now(),
      ...details,
    };
    this.emit(name, [event], (id) => this.has(id, 'webNavigation'));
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
    if (namespace === 'privacy') return this.privacy(extensionId, method, args);
    this.permitted(extensionId, namespace);
    if (namespace === 'tts') return this.speech.call(extensionId, method, args);
    if (namespace === 'search' && method === 'query') return this.search(extensionId, args[0], caller);
    if (namespace === 'pageCapture' && method === 'saveAsMHTML') return this.saveAsMhtml(extensionId, args[0]);
    if (namespace === 'tabCapture' && method === 'getMediaStreamId')
      return this.tabStreamId(extensionId, args[0], caller);
    if (!this.browserApis) throw new Error(`${namespace} is not available.`);
    return this.browserApis.call(namespace, method, args, {
      seesUrls: this.seesUrls(extensionId),
      tab: (contents) => this.tab(contents, extensionId),
    });
  }

  // shortcut: an optional privacy permission counts as granted without a prompt; add a grant store when another optional permission needs one.
  private mayUsePrivacy(extensionId: string): boolean {
    const manifest = this.session.extensions.getExtension(extensionId)?.manifest as Record<string, unknown> | undefined;
    return ['permissions', 'optional_permissions'].some((key) => {
      const list = manifest?.[key];
      return Array.isArray(list) && list.includes('privacy');
    });
  }

  private privacy(extensionId: string, method: string, [service, details]: unknown[]): unknown {
    // Read-only, and readable without the permission as before; it reports what pages really use.
    if (service === 'webRTCIPHandlingPolicy') {
      if (method !== 'get') throw new Error("Can't modify regular settings from an extension.");
      return { value: this.privacyHost?.webRtcPolicy?.() ?? 'default', levelOfControl: 'not_controllable' };
    }
    if (!this.mayUsePrivacy(extensionId)) throw new Error('Missing privacy permission');
    if (!this.privacyHost || !isPrivacyService(service)) throw new Error('Unsupported privacy setting');
    if (method === 'get') return this.privacyHost.get(extensionId, service);
    if (method === 'clear') return void this.privacyHost.set(extensionId, service, null);
    if (method !== 'set') throw new Error('Unsupported privacy method');
    const { value } = objectOf(details);
    if (typeof value !== 'boolean') throw new Error('The value must be a boolean.');
    this.privacyHost.set(extensionId, service, value);
    return undefined;
  }

  private search(extensionId: string, query: unknown, caller?: WebContents): undefined {
    const { text, disposition, tabId } = objectOf(query);
    if (disposition !== undefined && tabId !== undefined) throw new Error('Cannot set both disposition and tabId.');
    const url = this.browserApis?.searchUrl(text);
    if (!url) throw new Error('search is not available.');
    if (disposition === 'NEW_TAB' || disposition === 'NEW_WINDOW') {
      this.create(extensionId, { url, active: true });
      return undefined;
    }
    void this.targetTab(tabId, caller).loadURL(url);
    return undefined;
  }

  private saveAsMhtml(extensionId: string, details: unknown): Promise<Uint8Array> {
    const { tabId } = objectOf(details);
    if (typeof tabId !== 'number') throw new Error('A tabId is required.');
    const contents = this.targetTab(tabId);
    const url = contents.getURL();
    const { permissions, hosts } = this.grant(extensionId);
    // shortcut: activeTab counts at any time, as in captureVisibleTab.
    if (!/^https?:/i.test(url) || (!hostPermitted(hosts, url) && !permissions.includes('activeTab')))
      throw new Error('Cannot access contents of the page.');
    return pageMhtml(contents);
  }

  private tabStreamId(extensionId: string, options: unknown, caller?: WebContents): string {
    const { targetTabId, consumerTabId } = objectOf(options);
    const target = this.targetTab(targetTabId, caller);
    if (!debuggableUrl(target.getURL()) || !this.wasInvoked(extensionId, target))
      throw new Error('Extension has not been invoked for the current page (see activeTab permission).');
    // The id works once and only in the page it was made for, so a worker's id goes to its offscreen document.
    const consumer =
      consumerTabId !== undefined
        ? this.targetTab(consumerTabId)
        : caller && extensionIdOf(caller.getURL()) === extensionId
          ? caller
          : allWebContents
              .getAllWebContents()
              .find(
                (contents) =>
                  !contents.isDestroyed() &&
                  contents.getType() === 'remote' &&
                  extensionIdOf(contents.getURL()) === extensionId,
              );
    if (!consumer) throw new Error('No offscreen document to receive the stream.');
    return target.getMediaSourceId(consumer);
  }

  private seesUrls(extensionId: string): boolean {
    return this.has(extensionId, 'tabs');
  }

  private sendTo(extensionId: string, name: ExtensionBridgeEvent, args: unknown[]): void {
    this.emit(name, args, (id) => id === extensionId);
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

  forgetUserScripts(extensionId: string): void {
    this.scripts.forget(extensionId);
  }

  private tabCall(
    extensionId: string,
    method: unknown,
    raw: unknown,
    caller?: WebContents,
    worker?: ServiceWorkerMain,
  ): unknown {
    const args = listOf(raw);
    if (method === 'openOptionsPage') {
      const extension = this.session.extensions.getExtension(extensionId);
      const page = extension && optionsPage(extension.manifest as Manifest);
      if (!page) throw new Error('Could not create an options page.');
      const url = new URL(page, extension.url).href;
      const open = this.tabs().find((contents) => contents.getURL() === url);
      if (open) this.host.tabControl?.(open)?.activate();
      else this.create(extensionId, { url, active: true }, worker);
      return undefined;
    }
    if (method === 'captureVisibleTab') return this.captureVisibleTab(extensionId, args, caller);
    if (typeof method === 'string' && (method.startsWith('group') || method === 'ungroup'))
      return this.groups.call(extensionId, method, args, caller);
    if (method === 'highlight') {
      const { tabs, windowId } = (args[0] ?? {}) as { tabs?: unknown; windowId?: unknown };
      const indexes = Array.isArray(tabs) ? tabs : [tabs];
      const window = typeof windowId === 'number' ? windowId : this.currentWindow(caller);
      const target = this.tabs().find(
        (contents) => this.host.windowId(contents) === window && this.host.tabControl?.(contents)?.index === indexes[0],
      );
      if (!target) throw new Error(`No tab at index: ${String(indexes[0])}.`);
      this.host.tabControl?.(target)?.activate();
      return { ...chromeWindow(this.host.windows().find(({ id }) => id === window) ?? { id: window!, focused: true }) };
    }
    if (method === 'move' && Array.isArray(args[0])) {
      const { index } = (args[1] ?? {}) as { index?: unknown };
      return args[0].map((id: unknown, offset: number) =>
        this.tabCall(
          extensionId,
          'move',
          [id, { index: typeof index === 'number' && index !== -1 ? index + offset : index }],
          caller,
          worker,
        ),
      );
    }
    const objectFirst = method === 'update' && typeof args[0] === 'object' && args[0] !== null;
    const contents = this.targetTab(objectFirst || args[0] === undefined ? null : args[0], caller);
    const control = this.host.tabControl?.(contents) ?? null;
    if (method === 'get') return this.tab(contents, extensionId);
    if (method === 'update') {
      const properties = (objectFirst ? args[0] : (args[1] ?? {})) as Record<string, unknown>;
      const url = extensionTabUrl(properties.url, extensionId);
      if (url) contents.loadURL(url).catch(() => {});
      if (properties.active === true || properties.highlighted === true) control?.activate();
      if (typeof properties.pinned === 'boolean') control?.setPinned(properties.pinned);
      if (typeof properties.muted === 'boolean') {
        if (control) control.setMuted(properties.muted);
        else contents.setAudioMuted(properties.muted);
      }
      return this.tab(contents, extensionId);
    }
    if (method === 'move') {
      const { index } = (args[1] ?? {}) as { index?: unknown };
      if (typeof index !== 'number') throw new Error('Move needs an index.');
      control?.move(index === -1 ? Number.MAX_SAFE_INTEGER : index);
      return this.tab(contents, extensionId);
    }
    if (method === 'duplicate') {
      const copy = control?.duplicate();
      if (!copy) throw new Error(`Cannot duplicate tab: ${contents.id}.`);
      return this.tab(copy, extensionId);
    }
    if (method === 'discard') {
      const before = this.tab(contents, extensionId);
      if (!control?.discard()) throw new Error(`Cannot discard tab with id: ${contents.id}.`);
      // shortcut: Yalqen drops the page of a discarded tab, so the tab is reported once with its old id.
      return { ...before, discarded: true, active: false };
    }
    if (method === 'goBack' || method === 'goForward') {
      const history = contents.navigationHistory;
      if (method === 'goBack' ? !history.canGoBack() : !history.canGoForward())
        throw new Error('Cannot find a next page in history.');
      if (method === 'goBack') history.goBack();
      else history.goForward();
      return undefined;
    }
    throw new Error(`Unsupported tabs method: ${String(method)}`);
  }

  private currentWindow(caller?: WebContents): number | undefined {
    const windows = this.host.windows();
    const callerWindow = caller ? this.host.windowId(caller) : null;
    if (windows.some(({ id }) => id === callerWindow)) return callerWindow!;
    return (windows.find((window) => window.focused) ?? windows[0])?.id;
  }

  private targetTab(id: unknown, caller?: WebContents): WebContents {
    if (id !== null && id !== undefined) {
      // A popup window's page is a tab to extensions too, though it is not in Yalqen's tab strip.
      const contents =
        typeof id === 'number'
          ? ([...this.watched].find(
              (candidate) =>
                candidate.id === id &&
                !candidate.isDestroyed() &&
                (this.host.isTab(candidate) || this.host.viewType(candidate) === 'TAB'),
            ) ?? null)
          : null;
      if (!contents) throw new Error(`No tab with id: ${String(id)}.`);
      return contents;
    }
    if (caller && this.host.isTab(caller)) return caller;
    return this.activeTab(this.currentWindow(caller));
  }

  private async captureVisibleTab(extensionId: string, args: unknown[], caller?: WebContents): Promise<string> {
    const { permissions, hosts } = this.grant(extensionId);
    // shortcut: activeTab counts at any time, while Chrome grants it only after the user invokes the extension.
    if (!permissions.includes('activeTab') && !hosts.includes('<all_urls>'))
      throw new Error("Either the '<all_urls>' or 'activeTab' permission is required.");
    const [first, second] = args;
    const options = objectOf(typeof first === 'object' && first !== null ? first : second);
    const window = typeof first === 'number' && first !== -2 ? first : this.currentWindow(caller);
    const image = await this.activeTab(window).capturePage();
    if (options.format === 'png') return image.toDataURL();
    const quality = typeof options.quality === 'number' ? Math.max(0, Math.min(100, options.quality)) : 92;
    return `data:image/jpeg;base64,${image.toJPEG(quality).toString('base64')}`;
  }

  private tab(contents: WebContents, extensionId: string): Record<string, unknown> {
    const seesUrls = this.seesUrls(extensionId);
    const control = this.host.tabControl?.(contents) ?? null;
    return {
      id: contents.id,
      windowId: this.host.windowId(contents),
      index: control?.index ?? -1,
      active: this.host.isActive(contents),
      highlighted: this.host.isActive(contents),
      pinned: control?.pinned ?? false,
      groupId: control?.group ? this.groups.groupId(this.host.windowId(contents), control.group) : -1,
      audible: contents.isCurrentlyAudible(),
      mutedInfo: { muted: control?.muted ?? contents.isAudioMuted() },
      incognito: false,
      discarded: false,
      autoDiscardable: true,
      status: contents.isLoading() ? 'loading' : 'complete',
      ...(seesUrls ? { url: contents.getURL(), title: contents.getTitle() } : {}),
    };
  }
}
