import { contextBridge, ipcRenderer } from 'electron';
import { CommandBarChannel as channel, type CommandBarApi } from '../shared/types.js';
import { subscribe } from './subscribe.js';

const api: CommandBarApi = {
  onOpen: (listener) => subscribe(channel.open, listener),
  onSuggestions: (listener) => subscribe(channel.suggestions, listener),
  onArea: (listener) => subscribe(channel.area, listener),
  onZoom: (listener) => subscribe(channel.zoom, listener),
  send: (action) => ipcRenderer.send(channel.action, action),
};

contextBridge.exposeInMainWorld('yalqenCommand', api);
