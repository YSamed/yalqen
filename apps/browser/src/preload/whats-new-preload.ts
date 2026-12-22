import { contextBridge, ipcRenderer } from 'electron';
import { WhatsNewChannel, type WhatsNewApi } from '../shared/whats-new.js';
import { subscribe } from './subscribe.js';

const api: WhatsNewApi = {
  onColors: (listener) => void subscribe(WhatsNewChannel.colors, listener),
  close: () => ipcRenderer.send(WhatsNewChannel.close),
  installUpdate: () => ipcRenderer.send(WhatsNewChannel.install),
};

contextBridge.exposeInMainWorld('yalqenWhatsNew', api);
