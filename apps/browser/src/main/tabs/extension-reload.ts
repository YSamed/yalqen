import type { WebContents } from 'electron';
import { liveContents, type Tab } from './tab.js';
import type { TabFreezer } from './tab-freezer.js';

interface ReloadHost {
  tabs: readonly Tab[];
  navigations: WeakMap<Tab, number>;
  confirmClose(tab: Tab): Promise<boolean>;
  freezer: Pick<TabFreezer, 'unfreeze' | 'maybeFreeze'>;
}

export async function approveExtensionReload(
  host: ReloadHost,
  contents: WebContents,
): Promise<{ current(): boolean; reload(): Promise<boolean> } | null> {
  const tab = host.tabs.find((item) => liveContents(item) === contents);
  if (!tab) return null;
  const navigation = host.navigations.get(tab) ?? 0;
  const input = tab.activatedAt;
  const url = contents.getURL();
  const valid = (reloading = false) =>
    !contents.isDestroyed() &&
    liveContents(tab) === contents &&
    host.tabs.includes(tab) &&
    contents.getURL() === url &&
    tab.activatedAt === input &&
    ((host.navigations.get(tab) ?? 0) === navigation ||
      (reloading && (host.navigations.get(tab) ?? 0) === navigation + 1));
  if (!(await host.confirmClose(tab)) || !valid()) return null;
  let used = false;
  return {
    current: () => !used && valid(),
    reload: () => {
      if (used || !valid()) return Promise.resolve(false);
      used = true;
      host.freezer.unfreeze(tab);
      return new Promise((resolve) => {
        let done = false;
        const finish = (success: boolean) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (!contents.isDestroyed()) {
            contents.off('will-prevent-unload', authorize);
            contents.off('did-finish-load', loaded);
            contents.off('did-fail-load', failed);
            contents.off('destroyed', destroyed);
            host.freezer.maybeFreeze(tab);
          }
          resolve(success);
        };
        const authorize = (event: Electron.Event) => {
          if (valid(true)) event.preventDefault();
        };
        const loaded = () => finish(valid(true));
        const failed = (_event: unknown, code: number, _description: string, _url: string, main: boolean) => {
          if (main && code !== -3) finish(false);
        };
        const destroyed = () => finish(false);
        const timer = setTimeout(() => finish(false), 15_000);
        contents.prependListener('will-prevent-unload', authorize);
        contents.on('did-finish-load', loaded);
        contents.on('did-fail-load', failed);
        contents.on('destroyed', destroyed);
        try {
          contents.reload();
        } catch {
          finish(false);
        }
      });
    },
  };
}
