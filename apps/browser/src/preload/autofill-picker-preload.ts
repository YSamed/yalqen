import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { AutofillPickerChannel as channel, type AutofillPickerApi } from '../shared/types.js';

function listen<T>(name: string, listener: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(name, handler);
  return () => ipcRenderer.off(name, handler);
}

const api: AutofillPickerApi = {
  onOpen: (listener) => listen(channel.open, listener),
  onKey: (listener) => listen(channel.key, listener),
  onFilter: (listener) => listen(channel.filter, listener),
  size: (token, width, height) => ipcRenderer.send(channel.size, token, width, height),
  answer: (token, id) => ipcRenderer.send(channel.answer, token, id),
  manage: (token) => ipcRenderer.send(channel.manage, token),
};

contextBridge.exposeInMainWorld('yalqenAutofillPicker', api);
