import { ipcMain, webContents, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { ReadingListChannel } from '../../shared/reading-list.js';
import type { ReadingListStore } from './reading-list.js';

export function isLibraryFrame(event: IpcMainInvokeEvent, host: string): boolean {
  if (event.senderFrame !== event.sender.mainFrame) return false;
  try {
    const url = new URL(event.senderFrame!.url);
    return url.protocol === 'yalqen:' && url.host === host && url.pathname === '/';
  } catch {
    return false;
  }
}
export const validId = (id: unknown): id is string => typeof id === 'string' && id.length <= 128;
/** Tells every open page whose address starts with url that its data changed. */
export function notifyPages(url: string, channel: string): void {
  for (const contents of webContents.getAllWebContents())
    if (!contents.isDestroyed() && contents.getURL().startsWith(url)) contents.send(channel);
}
interface Host {
  store(contents: WebContents): ReadingListStore;
  owned(contents: WebContents): boolean;
  writable(contents: WebContents): boolean;
  changed(): void;
}
export function installReadingListHandlers(host: Host): void {
  const permitted = (event: IpcMainInvokeEvent) => isLibraryFrame(event, 'reading-list') && host.owned(event.sender);
  ipcMain.handle(ReadingListChannel.list, (event, query: unknown, status: unknown) => {
    if (
      !permitted(event) ||
      typeof query !== 'string' ||
      query.length > 200 ||
      !['all', 'read', 'unread'].includes(status as string)
    )
      return null;
    return { entries: host.store(event.sender).list(query, status as string), writable: host.writable(event.sender) };
  });
  ipcMain.handle(ReadingListChannel.read, (event, id: unknown, read: unknown) => {
    if (!permitted(event) || !host.writable(event.sender) || !validId(id) || typeof read !== 'boolean') return false;
    const saved = host.store(event.sender).setRead(id, read);
    if (saved) host.changed();
    return saved;
  });
  ipcMain.handle(ReadingListChannel.remove, (event, id: unknown) => {
    if (!permitted(event) || !host.writable(event.sender) || !validId(id)) return false;
    const saved = host.store(event.sender).remove(id);
    if (saved) host.changed();
    return saved;
  });
}
