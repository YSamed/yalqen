import { contextBridge, ipcRenderer } from 'electron';
import { AutofillPickerChannel as channel, type AutofillPickerApi } from '../shared/types.js';
import { subscribe } from './subscribe.js';

const api: AutofillPickerApi = {
  onOpen: (listener) => subscribe(channel.open, listener),
  onKey: (listener) => subscribe(channel.key, listener),
  onFilter: (listener) => subscribe(channel.filter, listener),
  size: (token, width, height) => ipcRenderer.send(channel.size, token, width, height),
  answer: (token, id) => ipcRenderer.send(channel.answer, token, id),
  manage: (token) => ipcRenderer.send(channel.manage, token),
};

contextBridge.exposeInMainWorld('yalqenAutofillPicker', api);
