import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, BrowserWindow, Menu, session, webContents } from 'electron';
import { finish, waitUntil } from '../../helpers/interface-harness.mjs';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionHost from '../../../dist/main/app/extension-host.js';
import extensionsModule from '../../../dist/main/extensions/extensions.js';
import interfacePages from '../../../dist/main/pages/interface-pages.js';
import internalPages from '../../../dist/main/pages/internal-pages.js';
import pageView from '../../../dist/main/tabs/page-view.js';
import miniWindow from '../../../dist/main/window/mini-window.js';
import miniExtensions from '../../../dist/main/window/mini-window-extensions.js';
import overlayView from '../../../dist/main/window/overlay-view.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-mini-extensions-')));
app.setPath('userData', path.join(profile, 'profile'));
internalPages.registerInternalScheme();
const pagePreload = path.join(profile, 'page-preload.js');
fs.writeFileSync(pagePreload, '');
const server = http.createServer((_request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end('<title>Shop</title><p>Shop</p>');
});
const deadline = setTimeout(() => app.exit(1), 40_000);
registerBeforeQuit(() => {
  clearTimeout(deadline);
  for (const window of BaseWindow.getAllWindows()) window.destroy();
  server.close();
  server.closeAllConnections();
});
registerWillQuit(() => removeDirectory(profile));

const PAGE = `window.seen = [];
const log = (text) => window.seen.push(text);
chrome.tabs.onUpdated.addListener((id, { status }) => log('updated:' + id + ':' + status));
chrome.tabs.onRemoved.addListener((id) => log('removed:' + id));
chrome.windows.onRemoved.addListener((id) => log('window removed:' + id));`;

finish(
  app.whenReady().then(async () => {
    interfacePages.serveInterface(session.defaultSession, path.resolve('dist/renderer'));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const site = `http://127.0.0.1:${server.address().port}/`;
    const source = path.join(profile, 'source');
    fs.mkdirSync(source);
    const manifest = {
      manifest_version: 3,
      name: 'Counter',
      version: '1.0',
      permissions: ['tabs'],
      host_permissions: ['<all_urls>'],
      action: { default_popup: 'popup.html' },
    };
    fs.writeFileSync(path.join(source, 'manifest.json'), JSON.stringify(manifest));
    fs.writeFileSync(path.join(source, 'page.html'), '<script src="page.js"></script>');
    fs.writeFileSync(path.join(source, 'page.js'), PAGE);
    fs.writeFileSync(path.join(source, 'popup.html'), '<title>Popup</title><p>Popup</p>');

    const daily = session.fromPartition('persist:mini-window-extensions');
    // Yalqen's own window, with only the parts the extension host asks for.
    let adopted = null;
    const main = new BaseWindow({ show: false });
    const browserWindow = {
      window: main,
      isPrivate: false,
      ownsExtensionSidePanel: () => false,
      tabs: {
        hasContents: (contents) => contents === adopted,
        isActiveContents: (contents) => contents === adopted,
        extensionControl: () => null,
        extensionGroups: () => null,
      },
    };
    const { extensionBridge, extensionPopup, watchMiniWindow } = extensionHost.createExtensionHost({
      daily,
      windows: [browserWindow],
      mainWindow: () => browserWindow,
      focusedFirst: () => [browserWindow],
      openWindow: () => browserWindow,
    });
    const extensions = new extensionsModule.ExtensionManager(path.join(profile, 'data'), daily, () => {});
    assert.equal(await extensions.install(source), null);
    const { id } = extensions.list()[0];
    const extensionPage = new BrowserWindow({ show: false, webPreferences: { session: daily } });
    await extensionPage.loadURL(`chrome-extension://${id}/page.html`);
    const inExtension = (code) => extensionPage.webContents.executeJavaScript(code);

    let menu = null;
    const buildMenu = Menu.buildFromTemplate;
    Menu.buildFromTemplate = (template) => {
      const built = buildMenu(template);
      built.popup = () => (menu = built);
      return built;
    };
    const context = { daily, extensions, extensionBridge, extensionPopup };
    const openMini = async () => {
      let mini;
      let overlay;
      miniWindow.openMiniWindow(site, {
        page: path.resolve('dist/renderer/peek.html'),
        icon: path.resolve('resources/icon-512.png'),
        colors: () => ({ accent: '#0f7fc6', tint: null }),
        createPageView: () => pageView.createPageView(pagePreload, daily),
        createOverlay: () => {
          const view = overlayView.createOverlayView(path.resolve('dist/preload/peek-preload.js'));
          overlay = view.webContents;
          return view;
        },
        upgradeHttp: () => null,
        attachExtensions: (opened) => {
          mini = opened;
          return miniExtensions.miniWindowExtensions(opened, context, watchMiniWindow);
        },
        onPromote: ({ view }) => {
          adopted = view.webContents;
          main.contentView.addChildView(view);
          return () => ({ action: 'deny' });
        },
      });
      const button = `document.querySelector('header button[aria-label="Extensions"]')`;
      await waitUntil(() => overlay.executeJavaScript(`${button} !== null`), 'the extensions button in the header');
      return { ...mini, overlay, button };
    };

    const first = await openMini();
    const tabId = first.contents.id;
    await waitUntil(async () => (await inExtension('seen')).includes(`updated:${tabId}:complete`), 'tabs.onUpdated');
    const tab = await inExtension(`chrome.tabs.get(${tabId})`);
    assert.equal(tab.windowId, first.window.id);
    assert.equal(tab.active, true);
    assert.equal(tab.url, site);

    // The menu shows the counter this page has, and the popup opens in the mini window.
    await inExtension(`chrome.action.setBadgeText({ tabId: ${tabId}, text: '3' })`);
    await first.overlay.executeJavaScript(`${first.button}.click()`);
    await waitUntil(() => menu !== null, 'the extensions menu');
    const item = menu.items.find(({ label }) => label === 'Counter (3)');
    assert.notEqual(item, undefined);
    const popup = () => webContents.getAllWebContents().find((contents) => contents.getURL().endsWith('/popup.html'));
    item.click();
    await waitUntil(() => popup() && !popup().isLoading(), 'the popup of the extension');
    assert.equal(extensionPopup.windowId(popup()), first.window.id);

    // Moved to the main window the page stays the same tab, in another window.
    const miniId = first.window.id;
    // The click closes its own window, sometimes before the answer to this call is back.
    await first.overlay
      .executeJavaScript("[...document.querySelectorAll('header button')].at(-2).click()")
      .catch(() => {});
    await waitUntil(() => first.window.isDestroyed(), 'the mini window to close');
    await waitUntil(async () => (await inExtension('seen')).includes(`window removed:${miniId}`), 'windows.onRemoved');
    assert.equal(popup(), undefined);
    assert.equal(first.contents.isDestroyed(), false);
    assert.equal((await inExtension(`chrome.tabs.get(${tabId})`)).windowId, main.id);
    assert.equal(extensionBridge.actionState(id, first.contents).badge, '3');
    assert.equal((await inExtension('seen')).includes(`removed:${tabId}`), false);

    const second = await openMini();
    const secondId = second.contents.id;
    await inExtension(`chrome.tabs.remove(${secondId})`);
    await waitUntil(() => second.window.isDestroyed(), 'tabs.remove to close the mini window');
    await waitUntil(async () => (await inExtension('seen')).includes(`removed:${secondId}`), 'tabs.onRemoved');

    console.log('PASS: the page of a mini window is a tab to extensions, with their menu and popup in its window');
  }),
);
