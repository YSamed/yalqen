import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  app,
  ipcMain,
  nativeImage,
  Notification,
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
import { callCookies, chromeCookieChange, cookieUrl, extensionGrant, hostPermitted } from './extension-cookies.js';
import { ExtensionMenus } from './extension-menus.js';
import { extensionFile, optionsPage, type Manifest } from './extension-manifest.js';
import { ExtensionLibrary, suggestedFilename, type LibraryNamespace, type LibraryStores } from './extension-library.js';
import { CHOOSE_NAME_TIMEOUT_MS } from '../library/download-manager.js';
import type { DownloadEntry } from '../library/downloads.js';
import { SidePanelApi } from './side-panel-api.js';
import { ActionApi, type ActionState } from './action-api.js';
import { SilentAuthFlows } from './auth-flow.js';
import { NET_REQUEST_PERMISSIONS, type NetRequestRules } from './net-request.js';
import type { PopupWindowOptions } from './extension-windows.js';
import { t } from '../../shared/i18n.js';
import type { AddressSuggestion } from '../../shared/command-bar-types.js';
import { debuggableUrl, DebuggerContexts } from './debugger-policy.js';
import { holdForExtension, releaseForExtension } from '../devtools/page-debugger.js';
import { findNativeHost, NativeMessaging, type NativePortOwner } from './native-messaging.js';
import { ExtensionBrowserApis, pageMhtml, type BrowserApiHost } from './browser-apis.js';
import { ExtensionSpeech } from './extension-speech.js';
import { isPrivacyService, type LevelOfControl, type PrivacyService } from '../../shared/privacy-services.js';
import {
  planScripts,
  registrationFor,
  USER_SCRIPT_PREFIX,
  UserScriptFiles,
  UserScriptStore,
  EXECUTE_DIRECTORY,
  type UserScriptState,
  type WorldProperties,
} from './user-scripts.js';

function pageOrigin(url: string): string {
  return URL.canParse(url) ? new URL(url).origin : url;
}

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

const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

// Chrome marks up suggestion descriptions with <match>, <dim> and <url>; Yalqen shows the plain text.
function omniboxSuggestion(keyword: string, content: string, description: string, name: string): AddressSuggestion {
  const title = description
    .replace(/<\/?(?:match|dim|url)>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
  return { kind: 'extension', title: title || content, url: `${keyword} ${content}`, hint: name };
}

// Chrome matches a group title against a pattern where * stands for any text.
function titleMatches(pattern: string, title: string): boolean {
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(title);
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
  private readonly workers = new Map<number, Receiver>();
  private readonly handled = new WeakSet<ServiceWorkerMain>();
  private readonly frames = new Map<WebContents, Receiver>();
  private readonly keepAlive = new Map<number, () => void>();
  private readonly watched = new Set<WebContents>();
  private readonly menus = new ExtensionMenus();
  private readonly notifications = new Map<string, Map<string, Notification>>();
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
  private omniboxSession: { extensionId: string; keyword: string } | null = null;
  private nextOmniboxRequest = 1;
  private readonly omniboxRequests = new Map<
    number,
    { extensionId: string; keyword: string; text: string; show: (list: AddressSuggestion[]) => void }
  >();
  private readonly omniboxDefaults = new Map<string, string>();
  private nextGroupId = 1;
  private readonly groupIds = new Map<string, number>();
  private readonly groupColors = new Map<number, string>();
  private readonly knownGroups = new Map<number, Map<string, boolean>>();
  private readonly debuggees = new Map<
    WebContents,
    { extensionId: string; release: () => void; contexts: DebuggerContexts }
  >();
  private readonly debugWatched = new WeakSet<WebContents>();
  private readonly userScriptStore = new UserScriptStore(join(app.getPath('userData'), 'extension-user-scripts'));
  private readonly userScriptQueues = new Map<string, Promise<unknown>>();
  private readonly userScriptUndo = new Map<
    string,
    { added: string[]; previous: UserScriptState['scripts']; files: UserScriptState['files'] }
  >();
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
    this.sidePanels = new SidePanelApi(
      session,
      host,
      (extensionId, name, args) => this.deliver(extensionId, name, args),
      (id) => this.tabContents(id),
    );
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
    ipcMain.handle(ExtensionBridgeChannel.createTab, (event, properties) =>
      this.create(this.frameExtension(event), properties),
    );
    ipcMain.handle(ExtensionBridgeChannel.removeTabs, (event, ids) => this.remove(this.frameExtension(event), ids));
    ipcMain.handle(ExtensionBridgeChannel.currentTab, (event) => {
      const extensionId = this.frameExtension(event);
      return this.host.isTab(event.sender) ? this.tab(event.sender, extensionId) : undefined;
    });
    ipcMain.handle(ExtensionBridgeChannel.cookies, (event, method, details) =>
      this.cookies(this.frameExtension(event), method, details),
    );
    ipcMain.handle(ExtensionBridgeChannel.windows, (event) => this.windows(this.frameExtension(event), event.sender));
    ipcMain.handle(ExtensionBridgeChannel.contextMenus, (event, method, args) =>
      this.contextMenus(this.frameExtension(event), method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.notifications, (event, method, args) =>
      this.notify(this.frameExtension(event), method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.library, (event, namespace, method, args) =>
      this.callLibrary(this.frameExtension(event), namespace, method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.sidePanel, (event, method, args) =>
      this.sidePanel(this.frameExtension(event), method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.action, (event, method, args) =>
      this.action(this.frameExtension(event), method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.webAuthFlow, (event, details) =>
      this.webAuthFlow(this.frameExtension(event), details),
    );
    ipcMain.handle(ExtensionBridgeChannel.netRequest, (event, method, args) =>
      this.callNetRequest(this.frameExtension(event), method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.queryTabs, (event, query) =>
      this.queryTabs(this.frameExtension(event), query, event.sender),
    );
    ipcMain.handle(ExtensionBridgeChannel.windowCall, (event, method, args) =>
      this.windowCall(this.frameExtension(event), method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.contexts, (event, filter) =>
      this.contexts(this.frameExtension(event), filter),
    );
    ipcMain.handle(ExtensionBridgeChannel.frames, (event, tabId) => this.frameList(this.frameExtension(event), tabId));
    ipcMain.handle(ExtensionBridgeChannel.omnibox, (event, method, args) =>
      this.omnibox(this.frameExtension(event), method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.debuggerCall, (event, method, args) =>
      this.debuggerCall(this.frameExtension(event), method, args, event.sender),
    );
    ipcMain.handle(ExtensionBridgeChannel.userScripts, (event, method, args) =>
      this.userScripts(this.frameExtension(event), method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.tabCall, (event, method, args) =>
      this.tabCall(this.frameExtension(event), method, args, event.sender),
    );
    ipcMain.handle(ExtensionBridgeChannel.nativeMessaging, (event, method, args) =>
      this.nativeMessaging(this.frameExtension(event), this.frameOwner(event), method, args),
    );
    ipcMain.handle(ExtensionBridgeChannel.browserCall, (event, namespace, method, args) =>
      this.browserCall(this.frameExtension(event), namespace, method, args, event.sender),
    );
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
    // A restricted extension runs from a copy that is rebuilt on load, which drops the files of its user scripts.
    session.extensions.on('extension-loaded', (_event, extension) => {
      void this.userScriptsQueued(extension.id, () => this.restoreUserScriptFiles(extension)).catch(() => {});
    });
    session.extensions.on('extension-unloaded', (_event, { id }) => {
      this.menus.call(id, 'removeAll', []);
      for (const notification of this.notifications.get(id)?.values() ?? []) notification.close();
      this.notifications.delete(id);
      this.sidePanels.forget(id);
      this.actions.forget(id);
      this.historyListeners.delete(id);
      this.filenameListeners.delete(id);
      for (const request of this.filenameRequests.values())
        if (request.waiting.delete(id) && request.waiting.size === 0) request.settle(null);
      this.silentAuth.cancel(id);
      this.nativeHosts.disconnectWhere((extensionId) => extensionId === id);
      for (const [contents, { extensionId }] of this.debuggees)
        if (extensionId === id) this.endDebugging(contents, null);
      this.speech.forget(id);
      this.invokedTabs.delete(id);
    });
    session.cookies.on('changed', (_event, cookie, cause, removed) => {
      const change = chromeCookieChange(cookie, cause, removed);
      if (!change) return;
      const url = cookieUrl(cookie);
      for (const receiver of this.receivers()) {
        const extensionId = receiver.extensionId();
        const grant = extensionId ? this.grant(extensionId) : null;
        if (grant?.permissions.includes('cookies') && hostPermitted(grant.hosts, url))
          receiver.send('cookies.onChanged', [change]);
      }
    });
  }

  isSilentAuth(contents: WebContents): boolean {
    return this.silentAuth.owns(contents);
  }

  attachLibrary(stores: LibraryStores): void {
    this.library = new ExtensionLibrary(stores, {
      wants: (permission) =>
        this.session.extensions.getAllExtensions().some(({ id }) => this.grant(id).permissions.includes(permission)),
      emit: (permission, name, args) => {
        for (const { id } of this.session.extensions.getAllExtensions()) {
          if (!this.grant(id).permissions.includes(permission)) continue;
          if (permission !== 'history' || this.historyListeners.has(id)) this.deliver(id, name, args);
          else for (const receiver of this.receivers()) if (receiver.extensionId() === id) receiver.send(name, args);
        }
      },
    });
  }

  attachPrivacy(host: PrivacyServicesHost): void {
    this.privacyHost = host;
  }

  privacyChanged(service: PrivacyService): void {
    const host = this.privacyHost;
    if (!host) return;
    for (const { id } of this.session.extensions.getAllExtensions())
      if (this.mayUsePrivacy(id)) this.deliver(id, 'privacy.onChange', [service, host.get(id, service)]);
  }

  attachBrowserApis(host: BrowserApiHost): void {
    const has = (id: string, permission: string) => this.grant(id).permissions.includes(permission);
    this.browserApis = new ExtensionBrowserApis(host, (permission, name, args) => {
      for (const { id } of this.session.extensions.getAllExtensions())
        if (has(id, permission)) this.deliver(id, name, args);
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
    const waiting = new Set(
      [...this.filenameListeners].filter((id) => this.grant(id).permissions.includes('downloads')),
    );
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
    this.groupsChanged(windowId);
    if (!contents || contents.session !== this.session || this.activeTabs.get(windowId) === contents.id) return;
    this.activeTabs.set(windowId, contents.id);
    this.emit('tabs.onActivated', [{ tabId: contents.id, windowId }]);
  }

  private groupKey(windowId: number, name: string): string {
    return `${windowId}\u0000${name}`;
  }

  private groupId(windowId: number, name: string): number {
    const key = this.groupKey(windowId, name);
    let id = this.groupIds.get(key);
    if (id === undefined) {
      id = this.nextGroupId++;
      this.groupIds.set(key, id);
    }
    return id;
  }

  private groupById(id: unknown): { windowId: number; name: string; collapsed: boolean } {
    for (const [key, value] of this.groupIds) {
      if (value !== id) continue;
      const [windowId, name] = key.split('\u0000');
      const group = this.host
        .groupControl?.(Number(windowId))
        ?.list()
        .find((item) => item.name === name);
      if (group) return { windowId: Number(windowId), name: group.name, collapsed: group.collapsed };
    }
    throw new Error(`No group with id: ${String(id)}.`);
  }

  private chromeGroup(windowId: number, name: string, collapsed: boolean): Record<string, unknown> {
    const id = this.groupId(windowId, name);
    return { id, windowId, title: name, color: this.groupColors.get(id) ?? 'grey', collapsed, shared: false };
  }

  // Yalqen names its groups and has no group events, so a change is found by comparing the lists; a rename made
  // in Yalqen's own interface therefore reads as a removed group and a new one.
  private groupsChanged(windowId: number): void {
    const groups = this.host.groupControl?.(windowId)?.list();
    if (!groups) return;
    const before = this.knownGroups.get(windowId);
    const after = new Map(groups.map(({ name, collapsed }) => [name, collapsed]));
    this.knownGroups.set(windowId, after);
    if (!before) return;
    const permitted = (name: ExtensionBridgeEvent, args: unknown[]) => {
      for (const receiver of this.receivers()) {
        const extensionId = receiver.extensionId();
        if (extensionId && this.grant(extensionId).permissions.includes('tabGroups')) receiver.send(name, args);
      }
    };
    for (const [name, collapsed] of after) {
      const group = this.chromeGroup(windowId, name, collapsed);
      if (!before.has(name)) permitted('tabGroups.onCreated', [group]);
      else if (before.get(name) !== collapsed) permitted('tabGroups.onUpdated', [group]);
    }
    for (const [name, collapsed] of before) {
      if (after.has(name)) continue;
      permitted('tabGroups.onRemoved', [this.chromeGroup(windowId, name, collapsed)]);
      const key = this.groupKey(windowId, name);
      this.groupColors.delete(this.groupIds.get(key)!);
      this.groupIds.delete(key);
    }
  }

  private groupCall(extensionId: string, method: unknown, args: unknown[], caller?: WebContents): unknown {
    if (method === 'group' || method === 'ungroup') {
      const options = (method === 'group' ? (args[0] ?? {}) : { tabIds: args[0] }) as {
        tabIds?: unknown;
        groupId?: unknown;
        createProperties?: { windowId?: unknown };
      };
      const ids = Array.isArray(options.tabIds) ? options.tabIds : [options.tabIds];
      if (ids.length === 0) throw new Error('No tabs given.');
      const tabs = ids.map((id) => this.targetTab(id as number, caller));
      if (method === 'ungroup') {
        for (const contents of tabs) this.host.tabControl?.(contents)?.setGroup(null);
        return undefined;
      }
      const existing = options.groupId === undefined ? null : this.groupById(options.groupId);
      const windowId =
        existing?.windowId ??
        (typeof options.createProperties?.windowId === 'number'
          ? options.createProperties.windowId
          : this.host.windowId(tabs[0]!));
      if (tabs.some((contents) => this.host.windowId(contents) !== windowId))
        throw new Error('Moving tabs between windows into a group is not supported.');
      const groups = this.host.groupControl?.(windowId);
      if (!groups) throw new Error(`No window with id: ${windowId}.`);
      const name = existing?.name ?? groups.newName(t('window.newFolderName'));
      for (const contents of tabs)
        if (!this.host.tabControl?.(contents)?.setGroup(name)) throw new Error('Cannot add the tab to a group.');
      return this.groupId(windowId, name);
    }
    this.permitted(extensionId, 'tabGroups');
    if (method === 'groupGet') {
      const { windowId, name, collapsed } = this.groupById(args[0]);
      return this.chromeGroup(windowId, name, collapsed);
    }
    if (method === 'groupQuery') {
      const query = (args[0] ?? {}) as Record<string, unknown>;
      const current = this.currentWindow(caller);
      return this.host
        .windows()
        .flatMap(({ id: windowId }) =>
          (this.host.groupControl?.(windowId)?.list() ?? []).map(({ name, collapsed }) =>
            this.chromeGroup(windowId, name, collapsed),
          ),
        )
        .filter(
          (group) =>
            (typeof query.collapsed !== 'boolean' || group.collapsed === query.collapsed) &&
            (typeof query.title !== 'string' || titleMatches(query.title, String(group.title))) &&
            (typeof query.color !== 'string' || group.color === query.color) &&
            (typeof query.windowId !== 'number' ||
              group.windowId === (query.windowId === -2 ? current : query.windowId)),
        );
    }
    if (method === 'groupUpdate') {
      const group = this.groupById(args[0]);
      const changes = (args[1] ?? {}) as { title?: unknown; color?: unknown; collapsed?: unknown };
      const groups = this.host.groupControl?.(group.windowId);
      const id = this.groupId(group.windowId, group.name);
      let name = group.name;
      if (typeof changes.color === 'string') {
        if (!GROUP_COLORS.includes(changes.color)) throw new Error(`Invalid color: ${changes.color}.`);
        this.groupColors.set(id, changes.color);
      }
      if (typeof changes.title === 'string' && changes.title.trim() !== '' && changes.title !== name) {
        const next = changes.title;
        if (groups?.list().some((item) => item.name === next))
          throw new Error('A group with this title already exists.');
        // The rename reports a change at once, so the id and the known list move to the new title first.
        const moveTitle = (from: string, to: string) => {
          this.groupIds.delete(this.groupKey(group.windowId, from));
          this.groupIds.set(this.groupKey(group.windowId, to), id);
          const known = this.knownGroups.get(group.windowId);
          if (known?.has(from)) {
            known.set(to, known.get(from)!);
            known.delete(from);
          }
        };
        moveTitle(name, next);
        if (!groups?.rename(name, next)) {
          moveTitle(next, name);
          throw new Error('Cannot rename the group.');
        }
        name = next;
      }
      if (typeof changes.collapsed === 'boolean') groups?.setCollapsed(name, changes.collapsed);
      const updated = this.chromeGroup(
        group.windowId,
        name,
        groups?.list().find((item) => item.name === name)?.collapsed ?? false,
      );
      if (changes.color !== undefined || changes.title !== undefined) this.groupsChangedBy(updated);
      return updated;
    }
    if (method === 'groupMove') {
      const group = this.groupById(args[0]);
      const { index } = (args[1] ?? {}) as { index?: unknown };
      if (typeof index !== 'number') throw new Error('Move needs an index.');
      const members = [...this.watched].filter(
        (contents) =>
          !contents.isDestroyed() &&
          this.host.isTab(contents) &&
          this.host.windowId(contents) === group.windowId &&
          this.host.tabControl?.(contents)?.group === group.name,
      );
      members.forEach((contents, offset) =>
        this.host.tabControl?.(contents)?.move(index === -1 ? Number.MAX_SAFE_INTEGER : index + offset),
      );
      return this.chromeGroup(group.windowId, group.name, group.collapsed);
    }
    throw new Error(`Unsupported tabGroups method: ${String(method)}`);
  }

  private groupsChangedBy(group: Record<string, unknown>): void {
    for (const receiver of this.receivers()) {
      const extensionId = receiver.extensionId();
      if (extensionId && this.grant(extensionId).permissions.includes('tabGroups'))
        receiver.send('tabGroups.onUpdated', [group]);
    }
  }

  windowCreated(state: ExtensionWindowState): void {
    this.emit('windows.onCreated', [chromeWindow(state)]);
  }

  windowFocusChanged(id: number): void {
    this.emit('windows.onFocusChanged', [id]);
  }

  windowRemoved(id: number): void {
    this.activeTabs.delete(id);
    this.knownGroups.delete(id);
    for (const [key, groupId] of this.groupIds)
      if (key.startsWith(`${id}\u0000`)) {
        this.groupIds.delete(key);
        this.groupColors.delete(groupId);
      }
    this.emit('windows.onRemoved', [id]);
  }

  menuItems(contents: WebContents, params: ContextMenuParams): MenuItemConstructorOptions[] {
    if (contents.session !== this.session) return [];
    return this.session.extensions.getAllExtensions().flatMap(({ id, name }) =>
      this.grant(id).permissions.includes('contextMenus')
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
    if (!this.session.extensions.getExtension(extensionId)) throw new Error('Unknown extension');
    if (!this.grant(extensionId).permissions.includes(permission)) throw new Error(`Missing ${permission} permission`);
  }

  sidePanelUrl(extensionId: string, tab: WebContents | null): string | null {
    return this.grant(extensionId).permissions.includes('sidePanel')
      ? this.sidePanels.panelUrl(extensionId, tab)
      : null;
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
    return this.actions.call(extensionId, method, Array.isArray(args) ? args : []);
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
    return this.sidePanels.call(extensionId, method, Array.isArray(args) ? args : []);
  }

  private callNetRequest(extensionId: string, method: unknown, args: unknown): Promise<unknown> {
    if (!this.session.extensions.getExtension(extensionId)) throw new Error('Unknown extension');
    const permissions = this.grant(extensionId).permissions;
    if (!NET_REQUEST_PERMISSIONS.some((permission) => permissions.includes(permission)))
      throw new Error('Missing declarativeNetRequest permission');
    if (!this.netRequest || typeof method !== 'string') throw new Error('Unsupported declarativeNetRequest method');
    return this.netRequest.call(extensionId, method, Array.isArray(args) ? args : []);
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
      const [requestId, suggestion] = Array.isArray(args) ? args : [];
      this.suggestFilename(extensionId, requestId, suggestion);
      return undefined;
    }
    return this.library.call(
      namespace as LibraryNamespace,
      method,
      Array.isArray(args) ? args : [],
      this.grant(extensionId).permissions,
    );
  }

  private contextMenus(extensionId: string, method: unknown, args: unknown): void {
    this.permitted(extensionId, 'contextMenus');
    this.menus.call(extensionId, method, Array.isArray(args) ? args : []);
  }

  // shortcut: no image or progress, icons load only from the extension or data urls, and buttons show only where Electron supports actions (macOS).
  private notify(extensionId: string, method: unknown, args: unknown): unknown {
    this.permitted(extensionId, 'notifications');
    const [id, options] = Array.isArray(args) ? args : [];
    const shown = this.notifications.get(extensionId) ?? new Map<string, Notification>();
    this.notifications.set(extensionId, shown);
    if (method === 'getAll') return Object.fromEntries([...shown.keys()].map((key) => [key, true]));
    if (method === 'getPermissionLevel') return Notification.isSupported() ? 'granted' : 'denied';
    if (method === 'clear') {
      const notification = typeof id === 'string' ? shown.get(id) : undefined;
      if (!notification) return false;
      shown.delete(id as string);
      notification.close();
      return true;
    }
    if (method !== 'create') throw new Error('Unsupported notifications method');
    if (!Notification.isSupported()) throw new Error('Notifications are not supported');
    const { title, message, buttons, silent, iconUrl } = (
      typeof options === 'object' && options !== null ? options : {}
    ) as {
      title?: unknown;
      message?: unknown;
      buttons?: unknown;
      silent?: unknown;
      iconUrl?: unknown;
    };
    if (typeof title !== 'string' || typeof message !== 'string')
      throw new Error('Notification title and message are required');
    const notificationId = typeof id === 'string' && id ? id : randomUUID();
    shown.get(notificationId)?.close();
    const notification = new Notification({
      title,
      body: message,
      silent: silent === true,
      icon: this.notificationIcon(extensionId, iconUrl),
      actions: (Array.isArray(buttons) ? buttons : []).slice(0, 2).map((button: { title?: unknown }) => ({
        type: 'button' as const,
        text: String(button?.title ?? ''),
      })),
    });
    shown.set(notificationId, notification);
    notification.on('click', () => this.deliver(extensionId, 'notifications.onClicked', [notificationId]));
    notification.on('action', (event) =>
      this.deliver(extensionId, 'notifications.onButtonClicked', [notificationId, event.actionIndex]),
    );
    notification.on('close', () => {
      if (shown.get(notificationId) !== notification) return;
      shown.delete(notificationId);
      this.deliver(extensionId, 'notifications.onClosed', [notificationId, true]);
    });
    notification.show();
    return notificationId;
  }

  private notificationIcon(extensionId: string, iconUrl: unknown): Electron.NativeImage | undefined {
    if (typeof iconUrl !== 'string' || !iconUrl) return undefined;
    const extension = this.session.extensions.getExtension(extensionId);
    const file = extension && !iconUrl.startsWith('data:') ? extensionFile(extension.path, extensionId, iconUrl) : null;
    const icon = iconUrl.startsWith('data:')
      ? nativeImage.createFromDataURL(iconUrl)
      : file
        ? nativeImage.createFromPath(file)
        : null;
    return icon && !icon.isEmpty() ? icon : undefined;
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

  private windows(extensionId: string, contents?: WebContents): ExtensionWindows {
    if (!this.session.extensions.getExtension(extensionId)) throw new Error('Unknown extension');
    return {
      currentId: contents ? this.host.windowId(contents) : null,
      windows: this.host.windows().map(chromeWindow),
    };
  }

  private emit(name: ExtensionBridgeEvent, args: unknown[]): void {
    for (const receiver of this.receivers()) {
      if (receiver.extensionId()) receiver.send(name, args);
    }
  }

  private grant(extensionId: string) {
    return extensionGrant(this.session.extensions.getExtension(extensionId)?.manifest);
  }

  private cookies(extensionId: string, method: unknown, details: unknown): Promise<unknown> {
    if (!this.session.extensions.getExtension(extensionId)) throw new Error('Unknown extension');
    return callCookies(this.session.cookies, this.grant(extensionId), method, details);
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
    worker.ipc.handle(ExtensionBridgeChannel.createTab, (_event, properties) =>
      this.create(extensionId, properties, worker),
    );
    worker.ipc.handle(ExtensionBridgeChannel.removeTabs, (_event, ids) => this.remove(extensionId, ids));
    worker.ipc.handle(ExtensionBridgeChannel.currentTab, () => undefined);
    worker.ipc.handle(ExtensionBridgeChannel.cookies, (_event, method, details) =>
      this.cookies(extensionId, method, details),
    );
    worker.ipc.handle(ExtensionBridgeChannel.windows, () => this.windows(extensionId));
    worker.ipc.handle(ExtensionBridgeChannel.contextMenus, (_event, method, args) =>
      this.contextMenus(extensionId, method, args),
    );
    worker.ipc.handle(ExtensionBridgeChannel.notifications, (_event, method, args) =>
      this.notify(extensionId, method, args),
    );
    worker.ipc.handle(ExtensionBridgeChannel.library, (_event, namespace, method, args) =>
      this.callLibrary(extensionId, namespace, method, args),
    );
    worker.ipc.handle(ExtensionBridgeChannel.sidePanel, (_event, method, args) =>
      this.sidePanel(extensionId, method, args),
    );
    worker.ipc.handle(ExtensionBridgeChannel.action, (_event, method, args) => this.action(extensionId, method, args));
    worker.ipc.handle(ExtensionBridgeChannel.webAuthFlow, (_event, details) =>
      this.webAuthFlow(extensionId, details, worker),
    );
    worker.ipc.handle(ExtensionBridgeChannel.netRequest, (_event, method, args) =>
      this.callNetRequest(extensionId, method, args),
    );
    worker.ipc.handle(ExtensionBridgeChannel.queryTabs, (_event, query) => this.queryTabs(extensionId, query));
    worker.ipc.handle(ExtensionBridgeChannel.windowCall, (_event, method, args) =>
      this.windowCall(extensionId, method, args, worker),
    );
    worker.ipc.handle(ExtensionBridgeChannel.contexts, (_event, filter) => this.contexts(extensionId, filter));
    worker.ipc.handle(ExtensionBridgeChannel.frames, (_event, tabId) => this.frameList(extensionId, tabId));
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
    worker.ipc.handle(ExtensionBridgeChannel.omnibox, (_event, method, args) =>
      this.omnibox(extensionId, method, args),
    );
    worker.ipc.handle(ExtensionBridgeChannel.debuggerCall, (_event, method, args) =>
      this.debuggerCall(extensionId, method, args, undefined, worker),
    );
    worker.ipc.handle(ExtensionBridgeChannel.userScripts, (_event, method, args) =>
      this.userScripts(extensionId, method, args),
    );
    worker.ipc.handle(ExtensionBridgeChannel.tabCall, (_event, method, args) =>
      this.tabCall(extensionId, method, args, undefined, worker),
    );
    worker.ipc.handle(ExtensionBridgeChannel.nativeMessaging, (_event, method, args) =>
      this.nativeMessaging(extensionId, nativeOwner, method, args),
    );
    worker.ipc.handle(ExtensionBridgeChannel.browserCall, (_event, namespace, method, args) =>
      this.browserCall(extensionId, namespace, method, args),
    );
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
    const manifest = this.session.extensions.getExtension(extensionId)?.manifest as
      { permissions?: unknown } | undefined;
    if (!Array.isArray(manifest?.permissions) || !manifest.permissions.includes('nativeMessaging'))
      throw new Error('The "nativeMessaging" permission is required');
    const [first, second] = Array.isArray(args) ? args : [];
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
    if (!this.session.extensions.getExtension(extensionId)) throw new Error('Unknown extension');
    const { url, active } = (typeof properties === 'object' && properties !== null ? properties : {}) as {
      url?: unknown;
      active?: unknown;
    };
    const contents = this.host.open(extensionTabUrl(url, extensionId), active !== false);
    if (!contents) throw new Error('No browser window to open the tab in');
    if (worker && !worker.isDestroyed()) this.keepAlive.set(contents.id, worker.startTask().end);
    return this.tab(contents, extensionId);
  }

  private remove(extensionId: string, ids: unknown): void {
    if (!this.session.extensions.getExtension(extensionId)) throw new Error('Unknown extension');
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const contents = typeof id === 'number' ? this.tabContents(id) : null;
      if (!contents || !this.host.close(contents)) throw new Error(`No tab with id: ${String(id)}`);
    }
  }

  private tabContents(id: number): WebContents | null {
    return (
      [...this.watched].find(
        (contents) => contents.id === id && !contents.isDestroyed() && this.host.isTab(contents),
      ) ?? null
    );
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
    const frameKey = (frame: WebFrameMain | null | undefined) => (frame?.parent ? frame.frameTreeNodeId : 0);
    contents.on('did-frame-navigate', (_event, url, _code, _status, isMainFrame, processId, routingId) => {
      const frame = frameOf(isMainFrame, processId, routingId);
      lastUrls.set(frameKey(frame), url);
      navigation('webNavigation.onCommitted', frame, { url, ...committed });
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame, processId, routingId) => {
      const frame = frameOf(isMainFrame, processId, routingId);
      const key = frameKey(frame);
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
      for (const receiver of this.receivers()) {
        if (receiver.extensionId())
          receiver.send('tabs.onRemoved', [contents.id, { windowId: lastWindow, isWindowClosing: false }]);
      }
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
    if (!this.session.extensions.getExtension(extensionId)) throw new Error('Unknown extension');
    const query = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const windows = this.host.windows();
    const lastFocused = (windows.find((window) => window.focused) ?? windows[0])?.id;
    const callerWindow = caller ? this.host.windowId(caller) : null;
    const current = windows.some((window) => window.id === callerWindow) ? callerWindow : lastFocused;
    const patterns = typeof query.url === 'string' ? [query.url] : Array.isArray(query.url) ? query.url : null;
    return [...this.watched]
      .filter((contents) => !contents.isDestroyed() && this.host.isTab(contents))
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
    if (!this.session.extensions.getExtension(extensionId)) throw new Error('Unknown extension');
    const args = Array.isArray(raw) ? raw : [];
    const state = (id: unknown) => this.host.windows().find((window) => window.id === id);
    if (method === 'create') {
      const options = (typeof args[0] === 'object' && args[0] !== null ? args[0] : {}) as Record<string, unknown>;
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
    const extension = this.session.extensions.getExtension(extensionId);
    if (!extension) throw new Error('Unknown extension');
    const filter = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const list = (key: string) => (Array.isArray(filter[key]) ? (filter[key] as unknown[]) : null);
    const background = Object.values(this.session.serviceWorkers.getAllRunning()).some(
      (worker) => worker.scope === extension.url,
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
    const frameId = (target: WebFrameMain) => (target.parent ? target.frameTreeNodeId : 0);
    return contents.mainFrame.framesInSubtree.map((frame) => ({
      frameId: frameId(frame),
      parentFrameId: frame.parent ? frameId(frame.parent) : -1,
      processId: frame.osProcessId,
      url: frame.url,
      errorOccurred: false,
      frameType: frame.parent ? 'sub_frame' : 'outermost_frame',
      documentLifecycle: 'active',
    }));
  }

  // Chrome numbers the main frame 0 and other frames by frame tree node id, like scripting.executeScript does.
  private navigation(
    name: ExtensionBridgeEvent,
    contents: WebContents,
    frame: WebFrameMain,
    details: Record<string, unknown>,
  ): void {
    const frameId = (target: WebFrameMain) => (target.parent ? target.frameTreeNodeId : 0);
    const event = {
      tabId: contents.id,
      url: frame.url,
      frameId: frameId(frame),
      parentFrameId: frame.parent ? frameId(frame.parent) : -1,
      timeStamp: Date.now(),
      ...details,
    };
    for (const receiver of this.receivers()) {
      const extensionId = receiver.extensionId();
      if (extensionId && this.grant(extensionId).permissions.includes('webNavigation')) receiver.send(name, [event]);
    }
  }

  private browserCall(
    extensionId: string,
    namespace: unknown,
    method: unknown,
    raw: unknown,
    caller?: WebContents,
  ): unknown {
    if (typeof namespace !== 'string' || typeof method !== 'string') throw new Error('Unsupported method');
    if (namespace === 'privacy') return this.privacy(extensionId, method, Array.isArray(raw) ? raw : []);
    this.permitted(extensionId, namespace);
    const args = Array.isArray(raw) ? raw : [];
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
    const { value } = (typeof details === 'object' && details !== null ? details : {}) as { value?: unknown };
    if (typeof value !== 'boolean') throw new Error('The value must be a boolean.');
    this.privacyHost.set(extensionId, service, value);
    return undefined;
  }

  private search(extensionId: string, query: unknown, caller?: WebContents): undefined {
    const { text, disposition, tabId } = (typeof query === 'object' && query !== null ? query : {}) as Record<
      string,
      unknown
    >;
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
    const { tabId } = (typeof details === 'object' && details !== null ? details : {}) as { tabId?: unknown };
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
    const { targetTabId, consumerTabId } = (typeof options === 'object' && options !== null ? options : {}) as Record<
      string,
      unknown
    >;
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
    return this.grant(extensionId).permissions.includes('tabs');
  }

  private sendTo(extensionId: string, name: ExtensionBridgeEvent, args: unknown[]): void {
    for (const receiver of this.receivers()) if (receiver.extensionId() === extensionId) receiver.send(name, args);
  }

  private endDebugging(contents: WebContents, reason: string | null): void {
    const session = this.debuggees.get(contents);
    if (!session) return;
    this.debuggees.delete(contents);
    session.release();
    if (!contents.isDestroyed()) releaseForExtension(contents);
    if (reason) this.sendTo(session.extensionId, 'debugger.onDetach', [{ tabId: contents.id }, reason]);
  }

  private debuggerCall(
    extensionId: string,
    method: unknown,
    raw: unknown,
    caller?: WebContents,
    worker?: ServiceWorkerMain,
  ): unknown {
    this.permitted(extensionId, 'debugger');
    const args = Array.isArray(raw) ? raw : [];
    if (method === 'getTargets')
      return [...this.watched]
        .filter((contents) => !contents.isDestroyed() && this.host.isTab(contents))
        .map((contents) => ({
          type: 'page',
          id: String(contents.id),
          tabId: contents.id,
          title: contents.getTitle(),
          url: contents.getURL(),
          attached: this.debuggees.has(contents),
        }));
    const target = (args[0] ?? {}) as { tabId?: unknown; sessionId?: unknown };
    if (typeof target.tabId !== 'number') throw new Error('Only tab targets are supported.');
    const contents = this.targetTab(target.tabId, caller);
    const session = this.debuggees.get(contents);
    if (method === 'attach') {
      if (session) throw new Error(`Another debugger is already attached to the tab with id: ${contents.id}.`);
      // Chrome keeps browser and other extensions' pages out of reach.
      if (!debuggableUrl(contents.getURL())) throw new Error('Cannot attach to this target.');
      holdForExtension(contents);
      this.debuggees.set(contents, {
        extensionId,
        release: worker && !worker.isDestroyed() ? worker.startTask().end : () => {},
        contexts: new DebuggerContexts(),
      });
      if (!this.debugWatched.has(contents)) {
        this.debugWatched.add(contents);
        contents.debugger.on('message', (_event, eventMethod, params, sessionId) => {
          const debuggee = this.debuggees.get(contents);
          if (!debuggee || sessionId) return;
          debuggee.contexts.observe(eventMethod, params);
          this.sendTo(debuggee.extensionId, 'debugger.onEvent', [{ tabId: contents.id }, eventMethod, params]);
        });
        // Chrome ends the session when the tab leaves the web for a browser page.
        contents.on('did-start-navigation', ({ url, isMainFrame }) => {
          if (isMainFrame && !debuggableUrl(url)) this.endDebugging(contents, 'target_closed');
        });
        contents.debugger.on('detach', () => this.endDebugging(contents, 'canceled_by_user'));
        contents.once('destroyed', () => this.endDebugging(contents, 'target_closed'));
      }
      return undefined;
    }
    if (!session || session.extensionId !== extensionId)
      throw new Error(`Debugger is not attached to the tab with id: ${contents.id}.`);
    if (method === 'detach') {
      this.endDebugging(contents, null);
      return undefined;
    }
    if (method === 'sendCommand') {
      const [, command, raw] = args;
      if (typeof command !== 'string') throw new Error('A command method is required.');
      if (target.sessionId !== undefined) throw new Error('Child sessions are not supported.');
      if (!debuggableUrl(contents.getURL())) throw new Error('Cannot access this target.');
      const params = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      const refusal = session.contexts.refusal(command, params);
      if (refusal) throw new Error(refusal);
      const contexts = session.contexts;
      return contents.debugger.sendCommand(command, params).then((result: unknown) => {
        contexts.created(command, result);
        return result;
      });
    }
    throw new Error(`Unsupported debugger method: ${String(method)}`);
  }

  private omniboxMatch(input: string): { extensionId: string; keyword: string; text: string } | null {
    for (const { id, manifest } of this.session.extensions.getAllExtensions()) {
      const keyword = (manifest as { omnibox?: { keyword?: unknown } }).omnibox?.keyword;
      if (typeof keyword !== 'string' || keyword === '') continue;
      if (input.toLowerCase().startsWith(`${keyword.toLowerCase()} `))
        return { extensionId: id, keyword, text: input.slice(keyword.length + 1) };
    }
    return null;
  }

  // Text typed after an extension's keyword and a space goes to that extension, as in Chrome's keyword mode.
  omniboxInput(input: string, show: (list: AddressSuggestion[]) => void): boolean {
    const match = this.omniboxMatch(input);
    if (!match) {
      this.omniboxCancel();
      return false;
    }
    if (this.omniboxSession?.extensionId !== match.extensionId) {
      this.omniboxCancel();
      this.omniboxSession = { extensionId: match.extensionId, keyword: match.keyword };
      this.deliver(match.extensionId, 'omnibox.onInputStarted', []);
    }
    const requestId = this.nextOmniboxRequest++;
    for (const [id, request] of this.omniboxRequests)
      if (request.extensionId === match.extensionId) this.omniboxRequests.delete(id);
    this.omniboxRequests.set(requestId, { ...match, show });
    show([this.omniboxDefault(match)]);
    this.deliver(match.extensionId, 'omnibox.onInputChanged', [match.text, requestId]);
    return true;
  }

  omniboxSubmit(input: string, newTab: boolean): boolean {
    const match = this.omniboxMatch(input);
    if (!match) return false;
    this.omniboxSession = null;
    this.omniboxRequests.clear();
    this.deliver(match.extensionId, 'omnibox.onInputEntered', [match.text, newTab ? 'newForegroundTab' : 'currentTab']);
    return true;
  }

  omniboxCancel(): void {
    const session = this.omniboxSession;
    if (!session) return;
    this.omniboxSession = null;
    this.omniboxRequests.clear();
    this.deliver(session.extensionId, 'omnibox.onInputCancelled', []);
  }

  private omniboxDefault({ extensionId, keyword, text }: { extensionId: string; keyword: string; text: string }) {
    const extension = this.session.extensions.getExtension(extensionId);
    const description = this.omniboxDefaults.get(extensionId)?.replaceAll('%s', text) ?? text;
    return omniboxSuggestion(keyword, text, description, extension?.name ?? '');
  }

  private omnibox(extensionId: string, method: unknown, raw: unknown): void {
    const args = Array.isArray(raw) ? raw : [];
    if (method === 'setDefaultSuggestion') {
      const { description } = (args[0] ?? {}) as { description?: unknown };
      if (typeof description !== 'string') throw new Error('A suggestion needs a description.');
      this.omniboxDefaults.set(extensionId, description);
      return;
    }
    if (method === 'suggest') {
      const request = typeof args[0] === 'number' ? this.omniboxRequests.get(args[0]) : undefined;
      if (!request || request.extensionId !== extensionId || !Array.isArray(args[1])) return;
      const name = this.session.extensions.getExtension(extensionId)?.name ?? '';
      const results = args[1].slice(0, 8).flatMap((item: unknown) => {
        const { content, description } = (item ?? {}) as { content?: unknown; description?: unknown };
        return typeof content === 'string' && typeof description === 'string'
          ? [omniboxSuggestion(request.keyword, content, description, name)]
          : [];
      });
      request.show([this.omniboxDefault(request), ...results]);
      return;
    }
    throw new Error(`Unsupported omnibox method: ${String(method)}`);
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
    void this.userScriptsQueued(extensionId, () => this.userScriptStore.forget(extensionId)).catch(() => {});
  }

  // One extension's calls run in order, so two registrations never save over each other.
  private userScriptsQueued<T>(extensionId: string, task: () => Promise<T>): Promise<T> {
    const next = (this.userScriptQueues.get(extensionId) ?? Promise.resolve()).then(task, task);
    this.userScriptQueues.set(
      extensionId,
      next.catch(() => {}),
    );
    return next;
  }

  private async restoreUserScriptFiles(extension: Electron.Extension): Promise<UserScriptState> {
    const version = String((extension.manifest as { version?: unknown }).version ?? '');
    const state = await this.userScriptStore.load(extension.id, version);
    if (state.scripts.length === 0) return state;
    const files = new UserScriptFiles(extension.path);
    const written = Object.fromEntries(
      await Promise.all(state.scripts.map(async (script) => [script.id, await files.files(script)] as const)),
    );
    const next = { ...state, files: written };
    await this.userScriptStore.save(extension.id, next);
    return next;
  }

  private userScripts(extensionId: string, method: unknown, raw: unknown): Promise<unknown> {
    const extension = this.session.extensions.getExtension(extensionId);
    if (!extension) throw new Error('Unknown extension');
    const manifest = extension.manifest as { permissions?: unknown; version?: unknown };
    if (!Array.isArray(manifest.permissions) || !manifest.permissions.includes('userScripts'))
      throw new Error('The "userScripts" permission is required');
    const args = Array.isArray(raw) ? raw : [];
    const run = async () => {
      const state = await this.userScriptStore.load(extensionId, String(manifest.version ?? ''));
      const files = new UserScriptFiles(extension.path);
      const save = async (next: UserScriptState) => {
        await this.userScriptStore.save(extensionId, next);
        await files.keepOnly(Object.values(next.files).flat());
      };
      const ids = (filter: unknown) => {
        const list = (filter as { ids?: unknown } | undefined)?.ids;
        return Array.isArray(list) ? new Set(list.filter((id): id is string => typeof id === 'string')) : null;
      };
      switch (method) {
        case 'register':
        case 'update': {
          const planned = planScripts(state, args[0], method);
          const written = Object.fromEntries(
            await Promise.all(planned.map(async (script) => [script.id, await files.files(script)] as const)),
          );
          const next = {
            ...state,
            scripts:
              method === 'register'
                ? [...state.scripts, ...planned]
                : state.scripts.map((script) => planned.find(({ id }) => id === script.id) ?? script),
            files: { ...state.files, ...written },
          };
          const token = randomUUID();
          this.userScriptUndo.set(token, {
            added: method === 'register' ? planned.map(({ id }) => id) : [],
            previous: state.scripts.filter((script) => planned.some(({ id }) => id === script.id)),
            files: Object.fromEntries(planned.map(({ id }) => [id, state.files[id] ?? []])),
          });
          await this.userScriptStore.save(extensionId, next);
          return { token, registrations: planned.map((script) => registrationFor(script, written[script.id]!)) };
        }
        case 'revert': {
          const undo = typeof args[0] === 'string' ? this.userScriptUndo.get(args[0]) : undefined;
          if (!undo) return undefined;
          this.userScriptUndo.delete(args[0] as string);
          const added = new Set(undo.added);
          await save({
            ...state,
            scripts: state.scripts
              .filter((script) => !added.has(script.id))
              .map((script) => undo.previous.find(({ id }) => id === script.id) ?? script),
            files: {
              ...Object.fromEntries(Object.entries(state.files).filter(([id]) => !added.has(id))),
              ...Object.fromEntries(Object.entries(undo.files).filter(([id]) => !added.has(id))),
            },
          });
          return undefined;
        }
        case 'settle':
          if (typeof args[0] === 'string') this.userScriptUndo.delete(args[0]);
          await files.keepOnly(Object.values(state.files).flat());
          return undefined;
        case 'getScripts': {
          const wanted = ids(args[0]);
          return state.scripts.filter((script) => !wanted || wanted.has(script.id));
        }
        case 'unregister': {
          const wanted = ids(args[0]);
          const removed = state.scripts.filter((script) => !wanted || wanted.has(script.id)).map(({ id }) => id);
          const gone = new Set(removed);
          await save({
            ...state,
            scripts: state.scripts.filter((script) => !gone.has(script.id)),
            files: Object.fromEntries(Object.entries(state.files).filter(([id]) => !gone.has(id))),
          });
          return removed.map((id) => USER_SCRIPT_PREFIX + id);
        }
        case 'registrations': {
          const restored = await this.restoreUserScriptFiles(extension);
          return restored.scripts.map((script) => registrationFor(script, restored.files[script.id] ?? []));
        }
        case 'configureWorld': {
          const { worldId, csp, messaging } = (args[0] ?? {}) as Record<string, unknown>;
          if (worldId !== undefined && (typeof worldId !== 'string' || worldId.startsWith('_')))
            throw new Error('Invalid worldId.');
          const world: WorldProperties = {
            ...(typeof worldId === 'string' ? { worldId } : {}),
            ...(typeof csp === 'string' ? { csp } : {}),
            ...(typeof messaging === 'boolean' ? { messaging } : {}),
          };
          await this.userScriptStore.save(extensionId, {
            ...state,
            worlds: [...state.worlds.filter((item) => item.worldId !== world.worldId), world],
          });
          return undefined;
        }
        case 'getWorldConfigurations':
          return state.worlds;
        case 'resetWorldConfiguration': {
          const worldId = typeof args[0] === 'string' ? args[0] : undefined;
          await this.userScriptStore.save(extensionId, {
            ...state,
            worlds: state.worlds.filter((item) => item.worldId !== worldId),
          });
          return undefined;
        }
        case 'executeFiles': {
          const injection = (args[0] ?? {}) as { js?: unknown; world?: unknown };
          const [script] = planScripts(
            { ...state, scripts: [] },
            [{ id: 'execute', matches: ['<all_urls>'], js: injection.js, world: injection.world }],
            'register',
          );
          return files.files(script!, EXECUTE_DIRECTORY);
        }
        default:
          throw new Error(`Unsupported userScripts method: ${String(method)}`);
      }
    };
    return this.userScriptsQueued(extensionId, run);
  }

  private tabCall(
    extensionId: string,
    method: unknown,
    raw: unknown,
    caller?: WebContents,
    worker?: ServiceWorkerMain,
  ): unknown {
    const extension = this.session.extensions.getExtension(extensionId);
    if (!extension) throw new Error('Unknown extension');
    const args = Array.isArray(raw) ? raw : [];
    if (method === 'openOptionsPage') {
      const page = optionsPage(extension.manifest as Manifest);
      if (!page) throw new Error('Could not create an options page.');
      const url = new URL(page, extension.url).href;
      const open = [...this.watched].find(
        (contents) => !contents.isDestroyed() && this.host.isTab(contents) && contents.getURL() === url,
      );
      if (open) this.host.tabControl?.(open)?.activate();
      else this.create(extensionId, { url, active: true }, worker);
      return undefined;
    }
    if (method === 'captureVisibleTab') return this.captureVisibleTab(extensionId, args, caller);
    if (typeof method === 'string' && (method.startsWith('group') || method === 'ungroup'))
      return this.groupCall(extensionId, method, args, caller);
    if (method === 'highlight') {
      const { tabs, windowId } = (args[0] ?? {}) as { tabs?: unknown; windowId?: unknown };
      const indexes = Array.isArray(tabs) ? tabs : [tabs];
      const window = typeof windowId === 'number' ? windowId : this.currentWindow(caller);
      const target = [...this.watched].find(
        (contents) =>
          !contents.isDestroyed() &&
          this.host.isTab(contents) &&
          this.host.windowId(contents) === window &&
          this.host.tabControl?.(contents)?.index === indexes[0],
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
    const window = this.currentWindow(caller);
    const active = [...this.watched].find(
      (contents) =>
        !contents.isDestroyed() &&
        this.host.isTab(contents) &&
        this.host.windowId(contents) === window &&
        this.host.isActive(contents),
    );
    if (!active) throw new Error('No active tab.');
    return active;
  }

  private async captureVisibleTab(extensionId: string, args: unknown[], caller?: WebContents): Promise<string> {
    const { permissions, hosts } = this.grant(extensionId);
    // shortcut: activeTab counts at any time, while Chrome grants it only after the user invokes the extension.
    if (!permissions.includes('activeTab') && !hosts.includes('<all_urls>'))
      throw new Error("Either the '<all_urls>' or 'activeTab' permission is required.");
    const [first, second] = args;
    const options = (typeof first === 'object' && first !== null ? first : (second ?? {})) as {
      format?: unknown;
      quality?: unknown;
    };
    const window = typeof first === 'number' && first !== -2 ? first : this.currentWindow(caller);
    const contents = [...this.watched].find(
      (candidate) =>
        !candidate.isDestroyed() &&
        this.host.isTab(candidate) &&
        this.host.windowId(candidate) === window &&
        this.host.isActive(candidate),
    );
    if (!contents) throw new Error('No active tab.');
    const image = await contents.capturePage();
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
      groupId: control?.group ? this.groupId(this.host.windowId(contents), control.group) : -1,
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
