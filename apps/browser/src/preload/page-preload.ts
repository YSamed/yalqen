import { contextBridge, ipcRenderer, webFrame } from 'electron';
import { WEB_STORE_ORIGIN } from '../shared/web-store.js';
import { setupWebStorePage } from './web-store.js';
import { setupAutofill } from './autofill.js';
import { setupPageGestures } from './page-gestures.js';
import { setupPasswordFields } from './password-fields.js';
import { setupInternalPageApis, setupSettingsApi } from './internal-page-apis.js';
import { setupTabTransition } from './tab-transition.js';
import { setupMediaSession } from './media-session.js';
import { holdMediaUntilShown } from './background-media.js';
import {
  BoostChannel,
  DARK_BORDER,
  DARK_EARLY_STYLE_ID,
  DARK_FETCH_KEY,
  DARK_TEXT,
  DARK_TONE_KEY,
  DARK_WORLD,
  type DarkStart,
} from '../shared/boosts.js';
import { READER_OPEN_CHANNEL, READER_WORLD } from '../shared/reader.js';

setupAutofill();
setupTabTransition();

if (window === window.top && /^https?:/.test(location.protocol)) {
  contextBridge.exposeInIsolatedWorld(DARK_WORLD, DARK_FETCH_KEY, (url: string) =>
    ipcRenderer.invoke(BoostChannel.darkFetch, url),
  );
  contextBridge.exposeInIsolatedWorld(DARK_WORLD, DARK_TONE_KEY, (tone: string) =>
    ipcRenderer.send(BoostChannel.darkTone, tone),
  );
}
if (window === window.top && typeof process !== 'undefined' && process.argv?.includes('--yalqen-dark-start')) {
  // Only tab views get the flag, because a sync message without a main-process listener never returns.
  // Sync so the dark theme is in place before the first paint instead of after dom-ready.
  const dark = ipcRenderer.sendSync(BoostChannel.darkStart) as DarkStart | null;
  if (dark) {
    coverUntilDark(dark.tone);
    webFrame
      .executeJavaScriptInIsolatedWorld(DARK_WORLD, [{ code: dark.code }])
      .catch(() => document.getElementById(DARK_EARLY_STYLE_ID)?.remove());
  }
}

// The dark engine takes a moment to compile on every load, so a small dark cover keeps the first paint from flashing white.
function coverUntilDark(tone: string): void {
  const style = document.createElement('style');
  style.id = DARK_EARLY_STYLE_ID;
  style.textContent = `html,body,body :not(iframe){background-color:${tone}!important;color:${DARK_TEXT}!important;border-color:${DARK_BORDER}!important}`;
  if (document.documentElement) return void document.documentElement.append(style);
  const observer = new MutationObserver(() => {
    if (!document.documentElement) return;
    observer.disconnect();
    document.documentElement.append(style);
  });
  observer.observe(document, { childList: true });
}

setupInternalPageApis();
setupPageGestures();
if (location.origin === WEB_STORE_ORIGIN && window === window.top) setupWebStorePage();
setupSettingsApi();

if (window === window.top && (location.protocol === 'https:' || location.protocol === 'http:')) {
  ipcRenderer.on(READER_OPEN_CHANNEL, (_event, code: string) => {
    void webFrame.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code }]).catch(() => {});
  });
  setupMediaSession();
  if (typeof process !== 'undefined' && process.argv?.includes('--yalqen-hold-media')) holdMediaUntilShown();
  setupPasswordFields();
}
