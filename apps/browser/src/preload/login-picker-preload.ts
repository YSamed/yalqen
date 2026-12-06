import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { LoginPickerChannel as channel, type LoginPickerApi, type LoginPickerOpen } from '../shared/types.js';

const api: LoginPickerApi = {
  onOpen: (listener) => {
    const handler = (_event: IpcRendererEvent, open: LoginPickerOpen) => listener(open);
    ipcRenderer.on(channel.open, handler);
    return () => ipcRenderer.off(channel.open, handler);
  },
  answer: (id) => ipcRenderer.send(channel.answer, id),
  manage: () => ipcRenderer.send(channel.manage),
};

contextBridge.exposeInMainWorld('yalqenLoginPicker', api);
