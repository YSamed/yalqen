import { contextBridge, ipcRenderer } from 'electron';
import { SitePromptChannel as channel, type SitePromptApi } from '../shared/types.js';
import { subscribe } from './subscribe.js';

const api: SitePromptApi = {
  onOpen: (listener) => subscribe(channel.open, listener),
  onMenu: (listener) => subscribe(channel.menu, listener),
  pick: (id) => ipcRenderer.send(channel.pick, id),
  answer: (action) => ipcRenderer.send(channel.answer, action),
  dismiss: () => ipcRenderer.send(channel.dismiss),
  openSettings: () => ipcRenderer.send(channel.settings),
};

contextBridge.exposeInMainWorld('yalqenSitePrompt', api);
