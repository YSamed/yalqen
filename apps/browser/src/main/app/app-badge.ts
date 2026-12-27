import { app, BaseWindow, ipcMain, nativeImage, type Session, type WebContents } from 'electron';
import { PageChannel } from '../../shared/ipc-types.js';
import { BADGE_BITMAP_SIZE, badgeBitmap, badgeLabel } from './badge-label.js';
import { preloadPath } from './paths.js';

// The badge each open page asked for; null is a badge without a number.
const badges = new Map<WebContents, number | null>();
let siteBadges = () => true;

export function routeAppBadges(browsing: Session): void {
  browsing.registerPreloadScript({ type: 'frame', filePath: preloadPath('app-badge') });
}

export function installAppBadge(enabled: () => boolean): void {
  siteBadges = enabled;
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

// Shows or clears the badge after the site badges setting changes or, on Windows, a window opens.
export function refreshAppBadge(): void {
  show();
}

function show(): void {
  const enabled = siteBadges();
  if (process.platform === 'win32') return showOverlay(badgeLabel(badges.values(), enabled));
  const total = [...badges.values()].reduce<number>((sum, count) => sum + (count ?? 0), 0);
  if (!enabled) app.setBadgeCount(0);
  else if (total === 0 && badges.size > 0) app.setBadgeCount();
  else app.setBadgeCount(total);
}

// app.setBadgeCount does nothing on Windows, where the badge is an overlay icon on each taskbar button.
function showOverlay(label: string): void {
  const image =
    label === ''
      ? null
      : nativeImage.createFromBitmap(badgeBitmap(label === '•' ? '' : label), {
          width: BADGE_BITMAP_SIZE,
          height: BADGE_BITMAP_SIZE,
          scaleFactor: 2,
        });
  for (const window of BaseWindow.getAllWindows()) if (!window.isDestroyed()) window.setOverlayIcon(image, label);
}
