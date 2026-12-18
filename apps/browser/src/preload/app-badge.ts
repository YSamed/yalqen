import { contextBridge, ipcRenderer } from 'electron';
import { PageChannel } from '../shared/ipc-types.js';

// Electron puts every page's badge on the one app icon and never takes it back when the page goes away,
// so the count goes to the main process, which knows the page it belongs to.
function routeAppBadge(send: (count: number | null) => void): void {
  const proto = Navigator.prototype as unknown as Record<string, unknown>;
  if (!('setAppBadge' in proto)) return;
  Object.assign(proto, {
    setAppBadge: async function setAppBadge(contents?: unknown) {
      const count = contents === undefined ? null : Math.trunc(Number(contents));
      if (count !== null && !(count >= 0 && count <= Number.MAX_SAFE_INTEGER))
        throw new TypeError("Failed to execute 'setAppBadge' on 'Navigator': Value is not a valid badge count.");
      send(count);
    },
    clearAppBadge: async function clearAppBadge() {
      send(0);
    },
  });
}

contextBridge.executeInMainWorld({
  func: routeAppBadge,
  args: [(count: number | null) => ipcRenderer.send(PageChannel.appBadge, count)],
});
