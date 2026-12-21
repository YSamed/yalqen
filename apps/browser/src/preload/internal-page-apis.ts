import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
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
  type ProfilesView,
  type ProfilesResult,
  type RequestRule,
  type SettingsApi,
  type SettingsSaveResult,
  type SettingsTransferResult,
  type SettingsValues,
  type SettingsView,
  type SitePermissionsView,
} from '../shared/types.js';
import {
  AgentBridgeChannel,
  type AgentBridgeView,
  type AgentSetupKind,
  type AgentClientId,
  type AgentConnections,
  type AgentSetupResult,
} from '../shared/agent.js';
import { SiteStorageChannel } from '../shared/site-storage.js';
import { READING_LIST_URL, ReadingListChannel, type ReadingListApi } from '../shared/reading-list.js';
import { BOOSTS_URL, BoostChannel, type BoostApi } from '../shared/boosts.js';
import { EASELS_URL, EaselChannel, type EaselApi } from '../shared/easels.js';
import { WORKSPACES_URL, WorkspaceChannel, type WorkspaceApi } from '../shared/workspaces.js';
import { accentHex } from '../shared/accent.js';

function subscribe<T>(name: string, listener: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(name, handler);
  return () => ipcRenderer.off(name, handler);
}

export function setupInternalPageApis(): void {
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
}

export function setupSettingsApi(): void {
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
      chooseSyncFolder: () =>
        ipcRenderer.invoke(settingsChannel.chooseSyncFolder) as Promise<SettingsSaveResult | null>,
      phoneLink: (action) => ipcRenderer.invoke(settingsChannel.phoneLink, action) as Promise<PhoneLinkView>,
      setSpaceTheme: (id, theme) =>
        ipcRenderer.invoke(settingsChannel.setSpaceTheme, id, theme) as Promise<SettingsView>,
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
}
