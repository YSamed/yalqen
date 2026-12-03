import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { ImportChannel as channel, type ImportApi } from '../shared/types.js';

const api: ImportApi = {
  onOpen: (listener) => {
    const handler = (_event: IpcRendererEvent, browsers: string[]) => listener(browsers);
    ipcRenderer.on(channel.open, handler);
    return () => ipcRenderer.off(channel.open, handler);
  },
  run: (name) => ipcRenderer.invoke(channel.run, name),
  close: () => ipcRenderer.send(channel.close),
};

contextBridge.exposeInMainWorld('yalqenImport', api);
