import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  SitePromptChannel as channel,
  type CardMenuOpen,
  type SitePromptApi,
  type SitePromptOpen,
} from '../shared/types.js';

const api: SitePromptApi = {
  onOpen: (listener) => {
    const handler = (_event: IpcRendererEvent, open: SitePromptOpen) => listener(open);
    ipcRenderer.on(channel.open, handler);
    return () => ipcRenderer.off(channel.open, handler);
  },
  onMenu: (listener) => {
    const handler = (_event: IpcRendererEvent, open: CardMenuOpen) => listener(open);
    ipcRenderer.on(channel.menu, handler);
    return () => ipcRenderer.off(channel.menu, handler);
  },
  pick: (id) => ipcRenderer.send(channel.pick, id),
  answer: (action) => ipcRenderer.send(channel.answer, action),
  dismiss: () => ipcRenderer.send(channel.dismiss),
  openSettings: () => ipcRenderer.send(channel.settings),
};

contextBridge.exposeInMainWorld('yalqenSitePrompt', api);
