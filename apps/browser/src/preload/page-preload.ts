import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron';
import {
  AutofillChannel,
  ExtensionsChannel,
  NEW_TAB_URL,
  PageChannel,
  PasswordsChannel,
  RequestRulesChannel,
  SETTINGS_URL,
  SettingsChannel as settingsChannel,
  SitePermissionsChannel,
  type ClearDataRequest,
  type ExtensionInfo,
  type PasswordsView,
  type PhoneLinkView,
  type ManualPassword,
  type PasswordTransferResult,
  type SavedLoginsView,
  type ProfilesView,
  type ProfilesResult,
  type RequestRule,
  type SettingsApi,
  type SettingsSaveResult,
  type SettingsTransferResult,
  type SettingsValues,
  type SettingsView,
  type SitePermissionsView,
  type SubmittedCredential,
} from '../shared/types.js';
import {
  AgentBridgeChannel,
  type AgentBridgeView,
  type AgentSetupKind,
  type AgentClientId,
  type AgentConnections,
  type AgentSetupResult,
} from '../shared/agent.js';
import { WEB_STORE_ORIGIN } from '../shared/web-store.js';
import { selectLogin } from '../shared/login-selection.js';
import { setupWebStorePage } from './web-store.js';
import { anchorOf, pickerIsOpen, setupAutofill, stylePickerButton, withPicker } from './autofill.js';
import { setupTabTransition } from './tab-transition.js';
import { setupMediaSession } from './media-session.js';
import { SiteStorageChannel } from '../shared/site-storage.js';
import { READING_LIST_URL, ReadingListChannel, type ReadingListApi } from '../shared/reading-list.js';
import {
  BOOSTS_URL,
  BoostChannel,
  DARK_BORDER,
  DARK_EARLY_STYLE_ID,
  DARK_FETCH_KEY,
  DARK_TEXT,
  DARK_TONE_KEY,
  DARK_WORLD,
  type BoostApi,
  type DarkStart,
} from '../shared/boosts.js';
import { EASELS_URL, EaselChannel, type EaselApi } from '../shared/easels.js';
import { WORKSPACES_URL, WorkspaceChannel, type WorkspaceApi } from '../shared/workspaces.js';
import { accentHex } from '../shared/accent.js';

setupAutofill();
setupTabTransition();

if (window === window.top && /^https?:/.test(location.protocol)) {
  contextBridge.exposeInIsolatedWorld(DARK_WORLD, DARK_FETCH_KEY, (url: string) =>
    ipcRenderer.invoke(BoostChannel.darkFetch, url),
  );
  contextBridge.exposeInIsolatedWorld(DARK_WORLD, DARK_TONE_KEY, (tone: string) =>
    ipcRenderer.send(BoostChannel.darkTone, tone),
  );
}
if (window === window.top && typeof process !== 'undefined' && process.argv?.includes('--yalqen-dark-start')) {
  // Only tab views get the flag, because a sync message without a main-process listener never returns.
  // Sync so the dark theme is in place before the first paint instead of after dom-ready.
  const dark = ipcRenderer.sendSync(BoostChannel.darkStart) as DarkStart | null;
  if (dark) {
    coverUntilDark(dark.tone);
    webFrame
      .executeJavaScriptInIsolatedWorld(DARK_WORLD, [{ code: dark.code }])
      .catch(() => document.getElementById(DARK_EARLY_STYLE_ID)?.remove());
  }
}

// The dark engine takes a moment to compile on every load, so a small dark cover keeps the first paint from flashing white.
function coverUntilDark(tone: string): void {
  const style = document.createElement('style');
  style.id = DARK_EARLY_STYLE_ID;
  style.textContent = `html,body,body :not(iframe){background-color:${tone}!important;color:${DARK_TEXT}!important;border-color:${DARK_BORDER}!important}`;
  if (document.documentElement) return void document.documentElement.append(style);
  const observer = new MutationObserver(() => {
    if (!document.documentElement) return;
    observer.disconnect();
    document.documentElement.append(style);
  });
  observer.observe(document, { childList: true });
}

if (location.href.split('#')[0] === NEW_TAB_URL && window === window.top) {
  ipcRenderer.on(PageChannel.newTabMarkColor, (_event, color: string) => {
    document.documentElement?.style.setProperty('--mark-color', color);
    document.documentElement?.toggleAttribute('data-mark-tint', color.toLowerCase() !== accentHex('mint'));
  });
}

if (location.href.startsWith(READING_LIST_URL) && window === window.top) {
  const api: ReadingListApi = {
    list: (query, status) => ipcRenderer.invoke(ReadingListChannel.list, query, status),
    setRead: (id, read) => ipcRenderer.invoke(ReadingListChannel.read, id, read),
    remove: (id) => ipcRenderer.invoke(ReadingListChannel.remove, id),
    onChange: (listener) => subscribe(ReadingListChannel.changed, listener),
  };
  contextBridge.exposeInMainWorld('yalqenReadingList', api);
}

if (location.href.startsWith(BOOSTS_URL) && window === window.top) {
  const api: BoostApi = {
    list: () => ipcRenderer.invoke(BoostChannel.list),
    save: (origin, boost) => ipcRenderer.invoke(BoostChannel.save, origin, boost),
    remove: (origin) => ipcRenderer.invoke(BoostChannel.remove, origin),
    onChange: (listener) => subscribe(BoostChannel.changed, listener),
  };
  contextBridge.exposeInMainWorld('yalqenBoosts', api);
}

if (location.href.startsWith(EASELS_URL) && window === window.top) {
  const api: EaselApi = {
    list: () => ipcRenderer.invoke(EaselChannel.list),
    open: (id) => ipcRenderer.invoke(EaselChannel.open, id),
    create: (name) => ipcRenderer.invoke(EaselChannel.create, name),
    rename: (id, name) => ipcRenderer.invoke(EaselChannel.rename, id, name),
    remove: (id) => ipcRenderer.invoke(EaselChannel.remove, id),
    add: (id, item) => ipcRenderer.invoke(EaselChannel.add, id, item),
    patch: (id, itemId, patch) => ipcRenderer.invoke(EaselChannel.patch, id, itemId, patch),
    moveItems: (id, itemIds, dx, dy) => ipcRenderer.invoke(EaselChannel.moveItems, id, itemIds, dx, dy),
    removeItems: (id, itemIds) => ipcRenderer.invoke(EaselChannel.removeItems, id, itemIds),
    undo: (id) => ipcRenderer.invoke(EaselChannel.undo, id),
    redo: (id) => ipcRenderer.invoke(EaselChannel.redo, id),
    onChange: (listener) => subscribe(EaselChannel.changed, listener),
  };
  contextBridge.exposeInMainWorld('yalqenEasels', api);
}

if (location.href.startsWith(WORKSPACES_URL) && window === window.top) {
  const api: WorkspaceApi = {
    list: () => ipcRenderer.invoke(WorkspaceChannel.list),
    save: (name) => ipcRenderer.invoke(WorkspaceChannel.save, name),
    open: (id) => ipcRenderer.invoke(WorkspaceChannel.open, id),
    rename: (id, name) => ipcRenderer.invoke(WorkspaceChannel.rename, id, name),
    remove: (id) => ipcRenderer.invoke(WorkspaceChannel.remove, id),
    onChange: (listener) => subscribe(WorkspaceChannel.changed, listener),
  };
  contextBridge.exposeInMainWorld('yalqenWorkspaces', api);
}
const GAP_MS = 350;
let swiping = false;
let gestureAt = -Infinity;
let gestureInScroller = false;
let gestureDirection = 0;

// Like Chromium, a scroller that is already at its end leaves the swipe to the browser.
function scrollsSideways(element: Element, direction: number): boolean {
  const room = element.scrollWidth - element.clientWidth;
  if (room <= 1) return false;
  const rightToLeft = getComputedStyle(element).direction === 'rtl';
  const left = element.scrollLeft + (rightToLeft ? room : 0);
  return direction < 0 ? left > 1 : left < room - 1;
}

// The page scrolls by the overflow of its root, or of its body while the root leaves it at visible.
function pageHidesOverflow(): boolean {
  const root = getComputedStyle(document.documentElement).overflowX;
  const overflow = root === 'visible' && document.body ? getComputedStyle(document.body).overflowX : root;
  return overflow === 'hidden' || overflow === 'clip';
}

function pageKeepsSwipe(event: WheelEvent): boolean {
  const direction = Math.sign(event.deltaX);
  for (const target of event.composedPath()) {
    if (!(target instanceof Element)) continue;
    const { overflowX, overscrollBehaviorX } = getComputedStyle(target);
    const root = target === document.documentElement || target === document.body;
    if (root && ['none', 'contain'].includes(overscrollBehaviorX)) return true;
    if (!['auto', 'scroll', 'overlay'].includes(overflowX)) continue;
    if (scrollsSideways(target, direction)) return true;
    if (target.scrollWidth > target.clientWidth + 1 && ['none', 'contain'].includes(overscrollBehaviorX)) return true;
  }
  const page = document.scrollingElement;
  return page !== null && !pageHidesOverflow() && scrollsSideways(page, direction);
}

// Momentum joins quick swipes into one stream of events, so the answer to one swipe must not stick to the next.
ipcRenderer.on(PageChannel.swipeStart, () => (gestureAt = -Infinity));

function reportSwipe(distance: number): void {
  swiping = distance !== 0;
  ipcRenderer.send(PageChannel.swipe, distance);
}

window.addEventListener(
  'wheel',
  (event) => {
    if (!event.isTrusted) return;
    if (
      event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    // A tilt wheel reports whole wheel notches; only touchpad swipes should navigate.
    const notches = (event as WheelEvent & { wheelDeltaX?: number }).wheelDeltaX ?? 0;
    if (process.platform !== 'darwin' && notches !== 0 && notches % 120 === 0) return;
    if (Math.abs(event.deltaX) < Math.abs(event.deltaY) * 1.25) {
      if (swiping) reportSwipe(0);
      return;
    }
    if (event.deltaX === 0) return;

    const now = performance.now();
    const direction = Math.sign(event.deltaX);
    if (now - gestureAt > GAP_MS) gestureInScroller = pageKeepsSwipe(event);
    else if (direction !== gestureDirection) gestureInScroller ||= pageKeepsSwipe(event);
    gestureDirection = direction;
    gestureAt = now;
    if (gestureInScroller) return;
    // The page handles the event after this listener, so its answer is known one task later.
    setTimeout(() => {
      if (event.defaultPrevented) gestureInScroller = true;
      else if (!gestureInScroller) reportSwipe(event.deltaX);
    });
  },
  { capture: true, passive: true },
);

// Electron's mouse events on a WebContents are unreliable, so the page reports presses to activate its split pane.
window.addEventListener('pointerdown', () => ipcRenderer.send(PageChannel.pointerDown), {
  capture: true,
  passive: true,
});

if (location.origin === WEB_STORE_ORIGIN && window === window.top) setupWebStorePage();

function subscribe<T>(name: string, listener: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(name, handler);
  return () => ipcRenderer.off(name, handler);
}

if (location.href.startsWith(SETTINGS_URL) && window === window.top) {
  const api: SettingsApi = {
    get: () => ipcRenderer.invoke(settingsChannel.get) as Promise<SettingsView>,
    update: (patch: Partial<SettingsValues>) =>
      ipcRenderer.invoke(settingsChannel.update, patch) as Promise<SettingsSaveResult>,
    clearData: (request: ClearDataRequest) => ipcRenderer.invoke(settingsChannel.clearData, request) as Promise<void>,
    makeDefault: () => ipcRenderer.invoke(settingsChannel.makeDefault) as Promise<SettingsView>,
    relaunch: () => ipcRenderer.invoke(settingsChannel.relaunch) as Promise<void>,
    checkForUpdates: () => ipcRenderer.invoke(settingsChannel.checkForUpdates) as Promise<void>,
    installUpdate: () => ipcRenderer.invoke(settingsChannel.installUpdate) as Promise<void>,
    chooseDownloadDirectory: () =>
      ipcRenderer.invoke(settingsChannel.chooseDownloadDirectory) as Promise<SettingsSaveResult | null>,
    chooseSyncFolder: () => ipcRenderer.invoke(settingsChannel.chooseSyncFolder) as Promise<SettingsSaveResult | null>,
    phoneLink: (action) => ipcRenderer.invoke(settingsChannel.phoneLink, action) as Promise<PhoneLinkView>,
    setSpaceTheme: (id, theme) => ipcRenderer.invoke(settingsChannel.setSpaceTheme, id, theme) as Promise<SettingsView>,
    spaceAction: (action, id, value) =>
      ipcRenderer.invoke(settingsChannel.spaceAction, action, id, value) as Promise<string | null>,
    showImportMenu: (kind: 'bookmarks' | 'history') =>
      ipcRenderer.invoke(settingsChannel.showImportMenu, kind) as Promise<void>,
    showImportScreen: () => ipcRenderer.invoke(settingsChannel.showImportScreen) as Promise<void>,
    transferSettings: (mode: 'import' | 'export') =>
      ipcRenderer.invoke(settingsChannel.transfer, mode) as Promise<SettingsTransferResult>,
    profiles: () => ipcRenderer.invoke(settingsChannel.profiles) as Promise<ProfilesView>,
    profileAction: (action, id, name) =>
      ipcRenderer.invoke(settingsChannel.profileAction, action, id, name) as Promise<ProfilesResult>,
    requestRules: () => ipcRenderer.invoke(RequestRulesChannel.list) as Promise<RequestRule[]>,
    saveRequestRules: (rules: RequestRule[]) =>
      ipcRenderer.invoke(RequestRulesChannel.save, rules) as Promise<RequestRule[]>,
    sitePermissions: () => ipcRenderer.invoke(SitePermissionsChannel.list) as Promise<SitePermissionsView>,
    setSitePermission: (origin, kind, decision) =>
      ipcRenderer.invoke(SitePermissionsChannel.set, origin, kind, decision) as Promise<SitePermissionsView>,
    forgetSitePermissions: (origin: string) =>
      ipcRenderer.invoke(SitePermissionsChannel.forget, origin) as Promise<SitePermissionsView>,
    siteIcons: (domains: string[]) =>
      ipcRenderer.invoke(settingsChannel.siteIcons, domains) as Promise<Record<string, string>>,
    openSystemSettings: (device) =>
      ipcRenderer.invoke(SitePermissionsChannel.openSystemSettings, device) as Promise<void>,
    extensions: () => ipcRenderer.invoke(ExtensionsChannel.list) as Promise<ExtensionInfo[]>,
    checkExtensionUpdates: () => ipcRenderer.invoke(ExtensionsChannel.checkUpdates) as Promise<string | null>,
    installExtension: () => ipcRenderer.invoke(ExtensionsChannel.install) as Promise<string | null>,
    openExtensionStore: () => ipcRenderer.invoke(ExtensionsChannel.openStore) as Promise<void>,
    removeExtension: (path: string) => ipcRenderer.invoke(ExtensionsChannel.remove, path) as Promise<void>,
    setExtensionEnabled: (path: string, enabled: boolean) =>
      ipcRenderer.invoke(ExtensionsChannel.setEnabled, path, enabled) as Promise<void>,
    setExtensionAccess: (path, access) =>
      ipcRenderer.invoke(ExtensionsChannel.setAccess, path, access) as Promise<string | null>,
    openExtensionOptions: (path: string) => ipcRenderer.invoke(ExtensionsChannel.openOptions, path) as Promise<void>,
    onChange: (listener) => subscribe<SettingsView>(settingsChannel.changed, listener),
    onExtensionsChange: (listener) => subscribe<ExtensionInfo[]>(ExtensionsChannel.changed, listener),
    savePassword: (value: ManualPassword) => ipcRenderer.invoke(PasswordsChannel.save, value) as Promise<boolean>,
    generatePassword: () => ipcRenderer.invoke(PasswordsChannel.generate) as Promise<string | null>,
    transferPasswords: (mode: 'import' | 'export') =>
      ipcRenderer.invoke(PasswordsChannel.transfer, mode) as Promise<PasswordTransferResult>,
    passwords: () => ipcRenderer.invoke(PasswordsChannel.list) as Promise<PasswordsView>,
    revealPassword: (id: string) => ipcRenderer.invoke(PasswordsChannel.reveal, id) as Promise<string | null>,
    copyPassword: (id: string) => ipcRenderer.invoke(PasswordsChannel.copy, id) as Promise<boolean>,
    copyUsername: (id: string) => ipcRenderer.invoke(PasswordsChannel.copyUsername, id) as Promise<boolean>,
    removePassword: (id: string) => ipcRenderer.invoke(PasswordsChannel.remove, id) as Promise<void>,
    allowSaving: (origin: string) => ipcRenderer.invoke(PasswordsChannel.allowSaving, origin) as Promise<void>,
    onPasswordsChange: (listener) => subscribe<PasswordsView>(PasswordsChannel.changed, listener),
    autofill: () => ipcRenderer.invoke(AutofillChannel.list),
    saveAutofill: (value) => ipcRenderer.invoke(AutofillChannel.save, value),
    readAutofill: (id) => ipcRenderer.invoke(AutofillChannel.read, id),
    removeAutofill: (id) => ipcRenderer.invoke(AutofillChannel.remove, id),
    onAutofillChange: (listener) =>
      subscribe<import('../shared/autofill.js').AutofillView>(AutofillChannel.changed, listener),
    siteStorage: (query, offset) => ipcRenderer.invoke(SiteStorageChannel.list, query, offset),
    clearSiteStorage: (domain) => ipcRenderer.invoke(SiteStorageChannel.clear, domain),
    agentBridge: () => ipcRenderer.invoke(AgentBridgeChannel.status) as Promise<AgentBridgeView>,
    copyAgentSetup: (kind: AgentSetupKind) => ipcRenderer.invoke(AgentBridgeChannel.copy, kind) as Promise<boolean>,
    regenerateAgentToken: () => ipcRenderer.invoke(AgentBridgeChannel.regenerate) as Promise<AgentBridgeView>,
    agentConnections: () => ipcRenderer.invoke(AgentBridgeChannel.connections) as Promise<AgentConnections | null>,
    connectAgent: (id: AgentClientId) =>
      ipcRenderer.invoke(AgentBridgeChannel.connect, id) as Promise<AgentSetupResult>,
    disconnectAgent: (id: AgentClientId) =>
      ipcRenderer.invoke(AgentBridgeChannel.disconnect, id) as Promise<AgentSetupResult>,
    onAgentBridgeChange: (listener) => subscribe<AgentBridgeView>(AgentBridgeChannel.changed, listener),
  };
  contextBridge.exposeInMainWorld('yalqenSettings', api);
}

const USERNAME_TYPES = new Set(['text', 'email', 'tel']);
const SUBMISSION_WATCH_MS = 10_000;
const SUBMISSION_POLL_MS = 100;
const FILL_WATCH_MS = 10_000;
const FILL_THROTTLE_MS = 100;

function hasToken(input: HTMLInputElement, token: string): boolean {
  return input.autocomplete.split(/\s+/).includes(token);
}

function isShown(input: HTMLInputElement): boolean {
  return input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
}

function isFillable(input: HTMLInputElement): boolean {
  return input.isConnected && !input.disabled && !input.readOnly && isShown(input);
}

function passwordInputs(scope: ParentNode): HTMLInputElement[] {
  return [...scope.querySelectorAll<HTMLInputElement>('input[type="password"]')];
}

function usernameFor(scope: ParentNode, password: HTMLInputElement): string {
  const inputs = [...scope.querySelectorAll<HTMLInputElement>('input')].filter((input) => input.value.trim());
  const tagged = inputs.find((input) => hasToken(input, 'username'));
  if (tagged) return tagged.value;
  const before = inputs.slice(0, inputs.indexOf(password) + 1).filter((input) => USERNAME_TYPES.has(input.type));
  return before.at(-1)?.value ?? '';
}

function submittedPassword(scope: ParentNode): HTMLInputElement | null {
  const passwords = passwordInputs(scope).filter((input) => input.value);
  return passwords.find((input) => hasToken(input, 'new-password')) ?? passwords[0] ?? null;
}

let submissionWatch = 0;

function watchForSuccess(password: HTMLInputElement): void {
  clearInterval(submissionWatch);
  const startedAt = performance.now();
  submissionWatch = window.setInterval(() => {
    if (performance.now() - startedAt > SUBMISSION_WATCH_MS) {
      clearInterval(submissionWatch);
      return;
    }
    const formGone = !(password.isConnected && isShown(password)) && !passwordInputs(document).some(isShown);
    if (!formGone) return;
    clearInterval(submissionWatch);
    ipcRenderer.send(PageChannel.credentialAccepted);
  }, SUBMISSION_POLL_MS);
}

function reportCredential(scope: ParentNode): void {
  const password = submittedPassword(scope);
  if (!password) return;
  const credential: SubmittedCredential = { username: usernameFor(scope, password), password: password.value };
  ipcRenderer.send(PageChannel.credentialSubmitted, credential);
  watchForSuccess(password);
}

interface LoginFields {
  username: HTMLInputElement | null;
  password: HTMLInputElement;
}

function loginFields(target?: HTMLInputElement): LoginFields | null {
  const scope = target?.form ?? document;
  const password =
    target?.type === 'password'
      ? target
      : passwordInputs(scope).find((input) => isFillable(input) && !hasToken(input, 'new-password'));
  if (!password || !isFillable(password) || hasToken(password, 'new-password')) return null;
  const form = password.form ?? document;
  if (passwordInputs(form).filter(isShown).length !== 1) return null;
  const inputs = [...form.querySelectorAll<HTMLInputElement>('input')].filter(
    (input) => input.isConnected && !input.disabled && isShown(input),
  );
  const username =
    inputs.find((input) => hasToken(input, 'username')) ??
    inputs
      .slice(0, inputs.indexOf(password))
      .filter((input) => USERNAME_TYPES.has(input.type))
      .at(-1) ??
    null;
  return { username, password };
}

function setValue(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

let savedLogins: Promise<SavedLoginsView> | null = null;
const filledPasswords = new WeakSet<HTMLInputElement>();
let pickerHost: HTMLElement | null = null;
let pickerButton: HTMLButtonElement | null = null;
let pickerFields: LoginFields | null = null;
let pickerMode: 'login' | 'generate' = 'login';
let picking = false;
let pickerObserver: ResizeObserver | null = null;

function positionPicker(): void {
  if (!pickerHost || !pickerFields) return;
  const input = pickerFields.password;
  const rect = input.getBoundingClientRect();
  pickerHost.hidden =
    !isFillable(input) || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth;
  pickerHost.style.setProperty('display', pickerHost.hidden ? 'none' : 'block', 'important');
  pickerHost.style.setProperty('left', `${Math.max(0, Math.min(rect.right + 6, innerWidth - 32))}px`, 'important');
  pickerHost.style.setProperty(
    'top',
    `${Math.max(0, Math.min(rect.top + (rect.height - 28) / 2, innerHeight - 28))}px`,
    'important',
  );
}

function showPicker(fields: LoginFields, label: string, mode: 'login' | 'generate' = 'login'): void {
  pickerMode = mode;
  if (pickerFields?.password !== fields.password) {
    pickerObserver?.disconnect();
    pickerObserver = new ResizeObserver(positionPicker);
    pickerObserver.observe(fields.password);
  }
  pickerFields = fields;
  if (!pickerHost) {
    pickerHost = document.createElement('div');
    pickerHost.dataset.yalqenLoginPicker = '';
    pickerHost.style.cssText =
      'all: initial !important; position: fixed !important; z-index: 2147483647 !important; width: 28px !important; height: 28px !important;';
    const shadow = pickerHost.attachShadow({ mode: 'closed' });
    pickerButton = document.createElement('button');
    pickerButton.type = 'button';
    pickerButton.addEventListener('click', async (event) => {
      if (!event.isTrusted || picking || !pickerFields) return;
      const fields = pickerFields;
      const mode = pickerMode;
      const generation = mode === 'generate' ? generationFields(fields.password) : null;
      const values = generation?.inputs.map((input) => input.value);
      picking = true;
      pickerButton!.disabled = true;
      try {
        if (mode === 'generate') {
          if (!generation) return;
          const generated = (await ipcRenderer.invoke(PageChannel.generatePassword, generation.length)) as
            string | null;
          const current = generationFields(fields.password);
          if (
            !generated ||
            !current ||
            current.password !== fields.password ||
            current.length !== generation.length ||
            current.inputs.length !== generation.inputs.length ||
            current.inputs.some((input, index) => input !== generation.inputs[index] || input.value !== values?.[index])
          )
            return;
          for (const input of current.inputs) setValue(input, generated);
          return;
        }
        await chooseLogin(fields, pickerButton!);
      } catch {
      } finally {
        picking = false;
        if (pickerButton) pickerButton.disabled = false;
      }
    });
    shadow.append(pickerButton);
    document.documentElement.append(pickerHost);
    document.addEventListener('scroll', positionPicker, { capture: true, passive: true });
    window.addEventListener('resize', positionPicker, { passive: true });
  }
  delete pickerHost!.dataset.yalqenLoginPicker;
  delete pickerHost!.dataset.yalqenPasswordGenerator;
  if (mode === 'login') pickerHost!.dataset.yalqenLoginPicker = '';
  else pickerHost!.dataset.yalqenPasswordGenerator = '';
  stylePickerButton(pickerButton!, mode === 'generate' ? 'sparkle' : 'key');
  pickerButton!.ariaLabel = label;
  pickerButton!.title = label;
  positionPicker();
}

function hidePicker(): void {
  pickerObserver?.disconnect();
  pickerFields = null;
  if (!pickerHost) return;
  pickerHost.hidden = true;
  pickerHost.style.setProperty('display', 'none', 'important');
}

async function openLoginChoice(fields: LoginFields, anchor: Element): Promise<void> {
  if (picking || pickerIsOpen()) return;
  picking = true;
  try {
    await chooseLogin(fields, anchor);
  } catch {
  } finally {
    picking = false;
  }
}

async function chooseLogin(fields: LoginFields, anchor: Element): Promise<void> {
  const password = fields.password.value;
  const filterField = fields.username && !fields.username.readOnly ? fields.username : null;
  const login = (await withPicker(
    () =>
      ipcRenderer.invoke(
        PageChannel.chooseSavedLogin,
        anchorOf(anchor, anchor === pickerButton),
        filterField?.value ?? '',
      ),
    [fields.username, fields.password, pickerHost].filter((field) => field !== null),
    filterField,
  )) as SubmittedCredential | null;
  if (
    !login ||
    !isFillable(fields.password) ||
    fields.password.value !== password ||
    (fields.username &&
      (!fields.username.isConnected ||
        fields.username.disabled ||
        !isShown(fields.username) ||
        (fields.username.readOnly && fields.username.value.trim() !== login.username)))
  )
    return;
  if (fields.username && !fields.username.readOnly) setValue(fields.username, login.username);
  setValue(fields.password, login.password);
  filledPasswords.add(fields.password);
}

function generationFields(
  target?: HTMLInputElement,
): { password: HTMLInputElement; inputs: HTMLInputElement[]; length: number } | null {
  const scope = target?.form ?? document;
  const password =
    target?.type === 'password' && hasToken(target, 'new-password')
      ? target
      : passwordInputs(scope).find((input) => hasToken(input, 'new-password') && isFillable(input));
  if (!password || !isFillable(password)) return null;
  const inputs = passwordInputs(password.form ?? document).filter(
    (input) => hasToken(input, 'new-password') && isFillable(input),
  );
  const minimum = Math.max(12, ...inputs.map((input) => input.minLength));
  const maximum = Math.min(128, ...inputs.map((input) => (input.maxLength < 0 ? 128 : input.maxLength)));
  if (minimum > maximum || maximum < 12) return null;
  return { password, inputs, length: Math.max(minimum, Math.min(20, maximum)) };
}

// Page scripts can read a filled password, so it waits for a real click or Tab on a login field. Focus is not enough
// because a script can move it. Keyup is not safe either: its target follows focus moved during keydown.
function fillFromGesture(event: Event): void {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const field = event.target instanceof HTMLInputElement ? event.target : event.target.closest('label')?.control;
  if (!(field instanceof HTMLInputElement)) return;
  savedLogins = null;
  void fillLogin(field, true, event.type === 'pointerdown');
}

async function fillLogin(target?: HTMLInputElement, byUser = false, openChoice = false): Promise<void> {
  target ??= document.activeElement instanceof HTMLInputElement ? document.activeElement : undefined;
  const generation = generationFields(target);
  if (generation) {
    savedLogins ??= (ipcRenderer.invoke(PageChannel.savedLogins) as Promise<SavedLoginsView>).catch(() => ({
      choices: [],
      chooseLabel: '',
    }));
    const { generateLabel } = await savedLogins;
    const current = generationFields(generation.password);
    if (generateLabel && current?.password === generation.password)
      showPicker({ username: null, password: generation.password }, generateLabel, 'generate');
    else if (!generateLabel) hidePicker();
    return;
  }
  const before = loginFields(target);
  if (!before) {
    if (pickerHost) {
      pickerHost.hidden = true;
      pickerHost.style.setProperty('display', 'none', 'important');
    }
    return;
  }
  savedLogins ??= (ipcRenderer.invoke(PageChannel.savedLogins) as Promise<SavedLoginsView>).catch(() => ({
    choices: [],
    chooseLabel: '',
  }));
  const { choices, chooseLabel } = await savedLogins;
  const fields = loginFields(before.password);
  if (!fields || fields.password !== before.password) return;
  if (choices.length === 0) {
    if (pickerMode === 'login') hidePicker();
    return;
  }
  showPicker(fields, chooseLabel);
  if (!byUser || fields.password.value || filledPasswords.has(fields.password)) return;
  if (target !== fields.password && target !== fields.username) return;
  const typed = fields.username?.value;
  const choice = selectLogin(choices, typed ?? '');
  if (!choice) {
    if (openChoice) await openLoginChoice(fields, target);
    return;
  }
  const login = (await ipcRenderer
    .invoke(PageChannel.fillSavedLogin, choice.id)
    .catch(() => null)) as SubmittedCredential | null;
  if (
    !login ||
    !isFillable(fields.password) ||
    fields.password.value ||
    filledPasswords.has(fields.password) ||
    fields.username?.value !== typed
  )
    return;
  if (fields.username && !fields.username.value.trim()) setValue(fields.username, login.username);
  setValue(fields.password, login.password);
  filledPasswords.add(fields.password);
}

if (window === window.top && (location.protocol === 'https:' || location.protocol === 'http:')) {
  setupMediaSession();
  let fillTimer = 0;
  let hasPasswordFields = false;
  const scheduleFill = () => {
    if (fillTimer) return;
    fillTimer = window.setTimeout(() => {
      fillTimer = 0;
      hasPasswordFields = document.querySelector('input[type="password"]') !== null;
      void fillLogin();
    }, FILL_THROTTLE_MS);
  };
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      hasPasswordFields = document.querySelector('input[type="password"]') !== null;
      void fillLogin();
      const observer = new MutationObserver((records) => {
        if (
          hasPasswordFields ||
          records.some((record) =>
            record.type === 'attributes'
              ? record.target instanceof HTMLInputElement && record.target.type === 'password'
              : Array.from(record.addedNodes).some(
                  (node) =>
                    node instanceof Element &&
                    (node.matches('input[type="password"]') || node.querySelector('input[type="password"]') !== null),
                ),
          )
        )
          scheduleFill();
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['type', 'autocomplete'],
      });
      window.setTimeout(() => observer.disconnect(), FILL_WATCH_MS);
    },
    { once: true },
  );
  document.addEventListener(
    'focusin',
    (event) => {
      if (!(event.target instanceof HTMLInputElement)) return;
      if (event.isTrusted) savedLogins = null;
      void fillLogin(event.target);
    },
    { capture: true },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'ArrowDown' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const fields = pickerFields;
      const field = event.target;
      if (!event.isTrusted || pickerMode !== 'login' || !fields || pickerHost?.hidden) return;
      if ((field !== fields.password && field !== fields.username) || fields.password.value) return;
      event.preventDefault();
      void openLoginChoice(fields, field === fields.password ? fields.password : fields.username!);
    },
    { capture: true },
  );
  document.addEventListener('pointerdown', fillFromGesture, { capture: true, passive: true });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) fillFromGesture(event);
    },
    { capture: true },
  );
  document.addEventListener(
    'submit',
    (event) => {
      if (event.isTrusted && event.target instanceof HTMLFormElement) reportCredential(event.target);
    },
    { capture: true },
  );
  document.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const button = event.target.closest('button, input[type="submit"], [role="button"]');
      if (button) reportCredential(button.closest('form') ?? document);
    },
    { capture: true },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (!event.isTrusted || event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
      if (event.target.type === 'password' || USERNAME_TYPES.has(event.target.type)) {
        reportCredential(event.target.form ?? document);
      }
    },
    { capture: true },
  );
}
