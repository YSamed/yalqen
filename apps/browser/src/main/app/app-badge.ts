import { app, ipcMain, type Session, type WebContents } from 'electron';
import { PageChannel } from '../../shared/ipc-types.js';
import { preloadPath } from './paths.js';

const supported = process.platform !== 'win32';
// The badge each open page asked for; null is a badge without a number.
const badges = new Map<WebContents, number | null>();

export function routeAppBadges(browsing: Session): void {
  if (supported) browsing.registerPreloadScript({ type: 'frame', filePath: preloadPath('app-badge') });
}

export function installAppBadge(): void {
  if (!supported) return;
  ipcMain.on(PageChannel.appBadge, (event, count: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame) return;
    if (count !== null && !(Number.isSafeInteger(count) && (count as number) >= 0)) return;
    if (count === 0) badges.delete(event.sender);
    else badges.set(event.sender, count as number | null);
    show();
  });
  app.on('web-contents-created', (_event, contents) => {
    let origin = '';
    contents.on('did-navigate', (_navigation, url) => {
      const next = URL.parse(url)?.origin ?? '';
      if (next !== origin && badges.delete(contents)) show();
      origin = next;
    });
    contents.once('destroyed', () => {
      badges.delete(contents);
      // Always, because a service worker sets the badge without this module knowing.
      show();
    });
  });
}

function show(): void {
  const total = [...badges.values()].reduce<number>((sum, count) => sum + (count ?? 0), 0);
  if (total === 0 && badges.size > 0) app.setBadgeCount();
  else app.setBadgeCount(total);
}
