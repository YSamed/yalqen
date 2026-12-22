import { contextBridge, ipcRenderer } from 'electron';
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
  type SettingsApi,
} from '../shared/types.js';
import { AgentBridgeChannel } from '../shared/agent.js';
import { SiteStorageChannel } from '../shared/site-storage.js';
import { READING_LIST_URL, ReadingListChannel, type ReadingListApi } from '../shared/reading-list.js';
import { BOOSTS_URL, BoostChannel, type BoostApi } from '../shared/boosts.js';
import { EASELS_URL, EaselChannel, type EaselApi } from '../shared/easels.js';
import { WORKSPACES_URL, WorkspaceChannel, type WorkspaceApi } from '../shared/workspaces.js';
import { accentHex } from '../shared/accent.js';
import { subscribe } from './subscribe.js';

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
      get: () => ipcRenderer.invoke(settingsChannel.get),
      update: (patch) => ipcRenderer.invoke(settingsChannel.update, patch),
      clearData: (request) => ipcRenderer.invoke(settingsChannel.clearData, request),
      makeDefault: () => ipcRenderer.invoke(settingsChannel.makeDefault),
      relaunch: () => ipcRenderer.invoke(settingsChannel.relaunch),
      checkForUpdates: () => ipcRenderer.invoke(settingsChannel.checkForUpdates),
      installUpdate: () => ipcRenderer.invoke(settingsChannel.installUpdate),
      chooseDownloadDirectory: () => ipcRenderer.invoke(settingsChannel.chooseDownloadDirectory),
      chooseSyncFolder: () => ipcRenderer.invoke(settingsChannel.chooseSyncFolder),
      phoneLink: (action) => ipcRenderer.invoke(settingsChannel.phoneLink, action),
      setSpaceTheme: (id, theme) => ipcRenderer.invoke(settingsChannel.setSpaceTheme, id, theme),
      spaceAction: (action, id, value) => ipcRenderer.invoke(settingsChannel.spaceAction, action, id, value),
      showImportMenu: (kind) => ipcRenderer.invoke(settingsChannel.showImportMenu, kind),
      showImportScreen: () => ipcRenderer.invoke(settingsChannel.showImportScreen),
      transferSettings: (mode) => ipcRenderer.invoke(settingsChannel.transfer, mode),
      profiles: () => ipcRenderer.invoke(settingsChannel.profiles),
      profileAction: (action, id, name) => ipcRenderer.invoke(settingsChannel.profileAction, action, id, name),
      requestRules: () => ipcRenderer.invoke(RequestRulesChannel.list),
      saveRequestRules: (rules) => ipcRenderer.invoke(RequestRulesChannel.save, rules),
      sitePermissions: () => ipcRenderer.invoke(SitePermissionsChannel.list),
      setSitePermission: (origin, kind, decision) =>
        ipcRenderer.invoke(SitePermissionsChannel.set, origin, kind, decision),
      forgetSitePermissions: (origin) => ipcRenderer.invoke(SitePermissionsChannel.forget, origin),
      siteIcons: (domains) => ipcRenderer.invoke(settingsChannel.siteIcons, domains),
      openSystemSettings: (device) => ipcRenderer.invoke(SitePermissionsChannel.openSystemSettings, device),
      extensions: () => ipcRenderer.invoke(ExtensionsChannel.list),
      checkExtensionUpdates: () => ipcRenderer.invoke(ExtensionsChannel.checkUpdates),
      installExtension: () => ipcRenderer.invoke(ExtensionsChannel.install),
      openExtensionStore: () => ipcRenderer.invoke(ExtensionsChannel.openStore),
      removeExtension: (path) => ipcRenderer.invoke(ExtensionsChannel.remove, path),
      setExtensionEnabled: (path, enabled) => ipcRenderer.invoke(ExtensionsChannel.setEnabled, path, enabled),
      setExtensionAccess: (path, access) => ipcRenderer.invoke(ExtensionsChannel.setAccess, path, access),
      openExtensionOptions: (path) => ipcRenderer.invoke(ExtensionsChannel.openOptions, path),
      onChange: (listener) => subscribe(settingsChannel.changed, listener),
      onExtensionsChange: (listener) => subscribe(ExtensionsChannel.changed, listener),
      savePassword: (value) => ipcRenderer.invoke(PasswordsChannel.save, value),
      generatePassword: () => ipcRenderer.invoke(PasswordsChannel.generate),
      transferPasswords: (mode) => ipcRenderer.invoke(PasswordsChannel.transfer, mode),
      passwords: () => ipcRenderer.invoke(PasswordsChannel.list),
      revealPassword: (id) => ipcRenderer.invoke(PasswordsChannel.reveal, id),
      copyPassword: (id) => ipcRenderer.invoke(PasswordsChannel.copy, id),
      copyUsername: (id) => ipcRenderer.invoke(PasswordsChannel.copyUsername, id),
      removePassword: (id) => ipcRenderer.invoke(PasswordsChannel.remove, id),
      allowSaving: (origin) => ipcRenderer.invoke(PasswordsChannel.allowSaving, origin),
      onPasswordsChange: (listener) => subscribe(PasswordsChannel.changed, listener),
      autofill: () => ipcRenderer.invoke(AutofillChannel.list),
      saveAutofill: (value) => ipcRenderer.invoke(AutofillChannel.save, value),
      readAutofill: (id) => ipcRenderer.invoke(AutofillChannel.read, id),
      removeAutofill: (id) => ipcRenderer.invoke(AutofillChannel.remove, id),
      onAutofillChange: (listener) => subscribe(AutofillChannel.changed, listener),
      siteStorage: (query, offset) => ipcRenderer.invoke(SiteStorageChannel.list, query, offset),
      clearSiteStorage: (domain) => ipcRenderer.invoke(SiteStorageChannel.clear, domain),
      agentBridge: () => ipcRenderer.invoke(AgentBridgeChannel.status),
      copyAgentSetup: (kind) => ipcRenderer.invoke(AgentBridgeChannel.copy, kind),
      regenerateAgentToken: () => ipcRenderer.invoke(AgentBridgeChannel.regenerate),
      agentConnections: () => ipcRenderer.invoke(AgentBridgeChannel.connections),
      connectAgent: (id) => ipcRenderer.invoke(AgentBridgeChannel.connect, id),
      disconnectAgent: (id) => ipcRenderer.invoke(AgentBridgeChannel.disconnect, id),
      onAgentBridgeChange: (listener) => subscribe(AgentBridgeChannel.changed, listener),
    };
    contextBridge.exposeInMainWorld('yalqenSettings', api);
  }
}
