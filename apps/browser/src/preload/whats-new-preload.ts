import { contextBridge, ipcRenderer } from 'electron';
import { WhatsNewChannel, type WhatsNewApi, type WhatsNewColors } from '../shared/whats-new.js';

const api: WhatsNewApi = {
  onColors: (listener) =>
    void ipcRenderer.on(WhatsNewChannel.colors, (_event, colors: WhatsNewColors) => listener(colors)),
  close: () => ipcRenderer.send(WhatsNewChannel.close),
  installUpdate: () => ipcRenderer.send(WhatsNewChannel.install),
};

contextBridge.exposeInMainWorld('yalqenWhatsNew', api);
