import { contextBridge, ipcRenderer } from 'electron';
import { ConfirmChannel as channel, type ConfirmApi } from '../shared/types.js';
import { subscribe } from './subscribe.js';

const api: ConfirmApi = {
  onOpen: (listener) => subscribe(channel.open, listener),
  answer: (answer) => ipcRenderer.send(channel.answer, answer),
};

contextBridge.exposeInMainWorld('yalqenConfirm', api);
