import { contextBridge, ipcRenderer } from 'electron';
import { WhatsNewChannel, type WhatsNewApi } from '../shared/whats-new.js';

const api: WhatsNewApi = { close: () => ipcRenderer.send(WhatsNewChannel.close) };

contextBridge.exposeInMainWorld('yalqenWhatsNew', api);
