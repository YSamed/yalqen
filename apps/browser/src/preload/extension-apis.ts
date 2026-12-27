import { contextBridge, ipcRenderer } from 'electron';
import { ExtensionBridgeChannel, type ExtensionBridgeEvent, suggestedShortcut } from '../shared/extension-bridge.js';

import type { Bridge, Dispatch } from './extension-apis/context.js';
import installExtensionApis from './extension-apis/install.js';

const dispatchers = new Map<ExtensionBridgeEvent, Dispatch>();
ipcRenderer.on(ExtensionBridgeChannel.event, (_event, name: ExtensionBridgeEvent, args: unknown[]) => {
  dispatchers.get(name)?.(...args);
});

const rethrowPlain = (error: Error): never => {
  throw new Error(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
};

const bridge: Bridge = {
  createTab: (properties) => ipcRenderer.invoke(ExtensionBridgeChannel.createTab, properties),
  removeTabs: (ids) => ipcRenderer.invoke(ExtensionBridgeChannel.removeTabs, ids),
  currentTab: () => ipcRenderer.invoke(ExtensionBridgeChannel.currentTab),
  cookies: (method, details) => ipcRenderer.invoke(ExtensionBridgeChannel.cookies, method, details),
  windows: () => ipcRenderer.invoke(ExtensionBridgeChannel.windows),
  contextMenus: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.contextMenus, method, args),
  notifications: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.notifications, method, args),
  library: (namespace, method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.library, namespace, method, args),
  sidePanel: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.sidePanel, method, args),
  action: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.action, method, args),
  netRequest: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.netRequest, method, args),
  frames: (tabId) => ipcRenderer.invoke(ExtensionBridgeChannel.frames, tabId),
  queryTabs: (query) => ipcRenderer.invoke(ExtensionBridgeChannel.queryTabs, query),
  contexts: (filter) => ipcRenderer.invoke(ExtensionBridgeChannel.contexts, filter),
  windowCall: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.windowCall, method, args),
  omnibox: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.omnibox, method, args).catch(rethrowPlain),
  browserCall: (namespace, method, args) =>
    ipcRenderer.invoke(ExtensionBridgeChannel.browserCall, namespace, method, args).catch(rethrowPlain),
  debuggerCall: (method, args) =>
    ipcRenderer.invoke(ExtensionBridgeChannel.debuggerCall, method, args).catch(rethrowPlain),
  userScripts: (method, args) =>
    ipcRenderer.invoke(ExtensionBridgeChannel.userScripts, method, args).catch(rethrowPlain),
  tabCall: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.tabCall, method, args).catch(rethrowPlain),
  nativeMessaging: (method, args) =>
    ipcRenderer.invoke(ExtensionBridgeChannel.nativeMessaging, method, args).catch(rethrowPlain),
  silentWebAuthFlow: (details) => ipcRenderer.invoke(ExtensionBridgeChannel.webAuthFlow, details).catch(rethrowPlain),
  webRequest: (method, args) => ipcRenderer.invoke(ExtensionBridgeChannel.webRequest, method, args).catch(rethrowPlain),
  shortcut: (suggested) => suggestedShortcut(suggested, globalThis.process?.platform ?? ''),
  subscribe: (event, dispatch) => {
    dispatchers.set(event, dispatch);
  },
};

// Electron runs the background page of a Manifest V2 extension without context isolation, so there the preload already
// shares the page's world and contextBridge refuses to work.
if (typeof process !== 'undefined' && process.type === 'renderer' && !process.contextIsolated)
  installExtensionApis(bridge);
else contextBridge.executeInMainWorld({ func: installExtensionApis, args: [bridge] });
ipcRenderer.send(ExtensionBridgeChannel.subscribe);
