import { contextBridge, ipcRenderer } from 'electron';
import { PeekChannel as channel, type PeekApi } from '../shared/types.js';
import { subscribe } from './subscribe.js';

const api: PeekApi = {
  onUpdate: (listener) => subscribe(channel.update, listener),
  send: (action) => ipcRenderer.send(channel.action, action),
  setFrame: (frame) => ipcRenderer.send(channel.frame, frame),
};

contextBridge.exposeInMainWorld('yalqenPeek', api);
