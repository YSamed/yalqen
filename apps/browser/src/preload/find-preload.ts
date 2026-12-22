import { contextBridge, ipcRenderer } from 'electron';
import { FindBarChannel as channel, type FindBarApi } from '../shared/types.js';
import { subscribe } from './subscribe.js';

const api: FindBarApi = {
  onOpen: (listener) => subscribe<unknown>(channel.open, (tint) => listener(typeof tint === 'string' ? tint : null)),
  onResult: (listener) => subscribe(channel.result, listener),
  send: (action) => ipcRenderer.send(channel.action, action),
};

contextBridge.exposeInMainWorld('yalqenFind', api);
