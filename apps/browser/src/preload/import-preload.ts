import { contextBridge, ipcRenderer } from 'electron';
import { ImportChannel as channel, type ImportApi } from '../shared/types.js';
import { subscribe } from './subscribe.js';

const api: ImportApi = {
  onOpen: (listener) => subscribe(channel.open, listener),
  onArea: (listener) => subscribe(channel.area, listener),
  run: (name) => ipcRenderer.invoke(channel.run, name),
  close: () => ipcRenderer.send(channel.close),
};

contextBridge.exposeInMainWorld('yalqenImport', api);
