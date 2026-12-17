import { ipcRenderer, webFrame } from 'electron';
import { ADBLOCK_SCRIPTLETS_CHANNEL } from '../shared/adblock.js';

// Sync so the scriptlets run before any page script, the timing uBlock-style rules are written for.
if (window === window.top && /^https?:$/.test(location.protocol)) {
  const code: unknown = ipcRenderer.sendSync(ADBLOCK_SCRIPTLETS_CHANNEL, location.href);
  if (typeof code === 'string' && code) void webFrame.executeJavaScript(code).catch(() => {});
}
