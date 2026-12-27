import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../../dist/main/extensions/extension-bridge.js';
import extensionsModule from '../../../dist/main/extensions/extensions.js';
import adblockModule from '../../../dist/main/privacy/adblock.js';
import cookiesModule from '../../../dist/main/privacy/third-party-cookies.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-mv2-')));
app.setPath('userData', path.join(profile, 'profile'));
const windows = [];
const deadline = setTimeout(() => {
  console.error('Manifest V2 test timeout');
  app.exit(1);
}, 40000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const received = new Map();
const server = http.createServer((request, response) => {
  received.set(request.url, request.headers);
  const script = request.url.endsWith('.js');
  response.setHeader('content-type', script ? 'text/javascript' : 'text/html');
  response.setHeader('x-server', 'original');
  if (script) response.end(`(window.ran ??= []).push(${JSON.stringify(request.url)})`);
  else if (request.url === '/frame') response.end('<p class="ad">framed ad</p><script src="/framed.js"></script>');
  else
    response.end(
      '<title>Page</title><p class="ad">ad</p><script src="/ok.js"></script><script src="/blocked.js"></script>' +
        '<script src="/redirected.js"></script><iframe src="/frame"></iframe>',
    );
});

const BACKGROUND = `window.seen = [];
const log = (text) => window.seen.push(text);
const all = { urls: ['<all_urls>'] };
chrome.webRequest.onBeforeRequest.addListener((details) => {
  log('request:' + details.type + ':' + details.tabId + ':' + (details.frameId > 0) + ':' + new URL(details.url).pathname);
  if (details.url.endsWith('/blocked.js')) return { cancel: true };
  if (details.url.endsWith('/redirected.js')) return { redirectUrl: chrome.runtime.getURL('stub.js') };
}, all, ['blocking']);
chrome.webRequest.onBeforeSendHeaders.addListener(({ requestHeaders }) => ({
  requestHeaders: [...requestHeaders, { name: 'X-Added', value: 'by extension' }],
}), all, ['blocking', 'requestHeaders']);
chrome.webRequest.onHeadersReceived.addListener(({ responseHeaders }) => ({
  responseHeaders: responseHeaders.map((header) =>
    header.name.toLowerCase() === 'x-server' ? { name: header.name, value: 'changed' } : header),
}), all, ['blocking', 'responseHeaders']);
chrome.webRequest.onCompleted.addListener((details) => log('completed:' + details.statusCode + ':' + new URL(details.url).pathname), all);
chrome.webRequest.onErrorOccurred.addListener((details) => log('error:' + details.error + ':' + new URL(details.url).pathname), all);
chrome.runtime.onInstalled.addListener(({ reason }) => log('installed:' + reason));
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  log('message:' + message);
  reply('answer');
});
chrome.contextMenus.create({ title: 'Do it', contexts: ['all'], onclick: (info, tab) => log('menu:' + tab.id) });
chrome.browserAction.setBadgeText({ text: '7' });
window.ask = (method, ...args) =>
  new Promise((resolve) => chrome.tabs[method](...args, (result) => resolve({ result, error: chrome.runtime.lastError?.message })));`;

const color = (frame) => frame.executeJavaScript("getComputedStyle(document.querySelector('.ad')).color");

async function eventually(what, check) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > 8000) throw Error(`Timeout: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const site = `http://127.0.0.1:${server.address().port}`;
    const source = path.join(profile, 'source');
    fs.mkdirSync(source);
    const write = (name, text) => fs.writeFileSync(path.join(source, name), text);
    write(
      'manifest.json',
      JSON.stringify({
        manifest_version: 2,
        name: 'Manifest V2 test',
        version: '1.0',
        permissions: ['tabs', 'webRequest', 'webRequestBlocking', 'contextMenus', '<all_urls>'],
        browser_action: { default_popup: 'popup.html' },
        // Runs as a persistent page, since Electron loses the event that should wake an event page.
        background: { scripts: ['background.js'], persistent: false },
        content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'], run_at: 'document_start' }],
        web_accessible_resources: ['stub.js'],
      }),
    );
    write('background.js', BACKGROUND);
    write(
      'content.js',
      "chrome.runtime.sendMessage('hello', (reply) => (document.documentElement.dataset.reply = reply));",
    );
    write('stub.js', "(window.ran ??= []).push('stub')");
    write('style.css', '.ad { color: rgb(1, 2, 3) }');
    write('popup.html', '<title>Popup</title><body></body>');
    write('blank.html', '');
    write('nest.html', '<iframe src="pane.html?nested"></iframe>');
    write('pane.html', '<p>Pane</p><script src="classic.js"></script><script src="module.js" type="module"></script>');
    write('classic.js', 'window.classic = typeof chrome.browserAction?.setBadgeText;');
    write(
      'module.js',
      `const module = typeof chrome.browserAction?.getBadgeText;
// False once another window touched the element first, which made uBlock Origin lose its own check boxes.
const own = document.querySelector('p') instanceof Element;
chrome.browserAction?.getBadgeText({}, (tab) =>
  top.postMessage({ classic: window.classic, module, insertCSS: typeof chrome.tabs.insertCSS, tab, own }, '*'));`,
    );

    const browsing = session.fromPartition('persist:extension-manifest-v2');
    let tab;
    let page;
    const bridge = new extensionBridge.ExtensionBridge(
      browsing,
      {
        open: () => null,
        close: () => false,
        isTab: (contents) => contents === page,
        viewType: () => null,
        windowId: () => tab?.id ?? -1,
        isActive: () => true,
        windows: () => (tab ? [{ id: tab.id, focused: true }] : []),
        openAction() {},
        openActionPopup: () => 'no-window',
        openSidePanel: () => null,
        closeSidePanel() {},
        sidePanelOpen: () => false,
      },
      path.resolve(import.meta.dirname, '../../../dist/preload/extension-apis.js'),
    );
    // The browser's own listeners are what silences Chromium's chrome.webRequest.
    const adBlocker = new adblockModule.AdBlocker(
      [browsing],
      path.join(profile, 'engine.bin'),
      () => false,
      () => false,
      (from, details) => bridge.decideRequest(from, details),
    );
    adBlocker.setEnabled(false);
    cookiesModule.setThirdPartyCookieBlocking(browsing, true);

    let background;
    app.on('web-contents-created', (_event, contents) => {
      contents.on('preload-error', (_error, _path, error) => {
        console.error(error);
        app.exit(1);
      });
      if (contents.getType() === 'backgroundPage') background = contents;
    });
    const manager = new extensionsModule.ExtensionManager(path.join(profile, 'data'), browsing, () => {});
    assert.equal(await manager.install(source), null);
    const { id } = manager.list()[0];
    assert.equal(manager.list()[0].error, null);
    const inBackground = (code) => background.executeJavaScript(code);
    await eventually('background page', async () => background && (await inBackground('typeof ask')) === 'function');
    bridge.dispatchInstalled(id, { reason: 'install' });
    await eventually('onInstalled', async () => (await inBackground('seen')).includes('installed:install'));
    assert.equal(bridge.actionState(id, null).badge, '7');

    tab = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(tab);
    page = tab.webContents;
    await page.loadURL(`${site}/page`);
    const tabId = page.id;
    assert.deepEqual((await page.executeJavaScript('ran')).sort(), ['/ok.js', 'stub']);
    assert.equal(received.has('/blocked.js'), false);
    assert.equal(received.get('/page')['x-added'], 'by extension');
    assert.equal(await page.executeJavaScript("fetch('/data').then((r) => r.headers.get('x-server'))"), 'changed');
    assert.equal(await page.executeJavaScript('document.documentElement.dataset.reply'), 'answer');
    await eventually('request events', async () => {
      const seen = await inBackground('seen');
      return [
        `request:main_frame:${tabId}:false:/page`,
        `request:script:${tabId}:false:/ok.js`,
        `request:sub_frame:${tabId}:true:/frame`,
        `request:script:${tabId}:true:/framed.js`,
        'completed:200:/ok.js',
        'error:net::ERR_BLOCKED_BY_CLIENT:/blocked.js',
        'message:hello',
      ].every((entry) => seen.includes(entry));
    }).catch(async (error) => {
      console.error(await inBackground('seen'));
      throw error;
    });

    // Without a tab id: Chromium would end the extension's process for it.
    assert.deepEqual((await inBackground("ask('executeScript', { code: 'document.title' })")).result, ['Page']);
    assert.deepEqual((await inBackground("ask('executeScript', null, { code: '1 + 1' })")).result, [2]);
    const failed = await inBackground("ask('executeScript', 99999, { code: '1' })");
    assert.equal(typeof failed.error, 'string');

    const [frame] = page.mainFrame.frames;
    await inBackground(`ask('insertCSS', ${tabId}, { file: 'style.css', allFrames: true })`);
    assert.equal(await color(page.mainFrame), 'rgb(1, 2, 3)');
    assert.equal(await color(frame), 'rgb(1, 2, 3)');
    await inBackground(`ask('removeCSS', ${tabId}, { file: 'style.css', allFrames: true })`);
    assert.equal(await color(page.mainFrame), 'rgb(0, 0, 0)');
    assert.equal(await color(frame), 'rgb(0, 0, 0)');
    const only = `{ code: '.ad { color: rgb(4, 5, 6) !important }', frameId: ${frame.frameTreeNodeId}, cssOrigin: 'user' }`;
    await inBackground(`ask('insertCSS', ${tabId}, ${only})`);
    assert.equal(await color(page.mainFrame), 'rgb(0, 0, 0)');
    assert.equal(await color(frame), 'rgb(4, 5, 6)');

    const [item] = bridge.menuItems(page, { mediaType: 'none', selectionText: '', pageURL: page.getURL() });
    assert.equal(item.label, 'Do it');
    item.click();
    await eventually('menu onclick', async () => (await inBackground('seen')).includes(`menu:${tabId}`));

    const popup = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(popup);
    await popup.loadURL(`chrome-extension://${id}/popup.html`);
    assert.equal(
      await popup.webContents.executeJavaScript('chrome.extension.getBackgroundPage().seen.length > 0'),
      true,
    );
    const popups = () =>
      inBackground("chrome.extension.getViews({ type: 'popup' }).map((view) => view.document.title)");
    await eventually('getViews', async () => (await popups()).includes('Popup'));

    // Frames of an extension page have the APIs before their first script runs, however they got their document.
    const frames = `Promise.all([
      (frame) => { frame.src = 'pane.html?src'; },
      (frame) => { frame.src = 'blank.html'; frame.onload = () => {
        frame.onload = null;
        frame.contentWindow.location.replace('pane.html?replace');
      }; },
      (frame) => { frame.src = 'nest.html'; },
    ].map((start) => new Promise((resolve) => {
      const frame = document.createElement('iframe');
      addEventListener('message', ({ source, data }) => {
        if (source === frame.contentWindow || source.parent === frame.contentWindow) resolve(data);
      });
      start(frame);
      document.body.append(frame);
    })))`;
    const pane = { classic: 'function', module: 'function', insertCSS: 'function', tab: '7', own: true };
    for (let round = 0; round < 5; round++)
      assert.deepEqual(await popup.webContents.executeJavaScript(frames), [pane, pane, pane]);
    popup.destroy();

    // A page that goes away while requests wait for it must not hold them.
    await inBackground(
      "chrome.webRequest.onBeforeRequest.addListener(() => { for (;;); }, { urls: ['*://*/hang*'] }, ['blocking'])",
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    const hanging = page.executeJavaScript("fetch('/hang').then((r) => r.status)");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(received.has('/hang'), false);
    background.forcefullyCrashRenderer();
    assert.equal(await hanging, 200);

    manager.remove(source);
    await page.loadURL(`${site}/page`);
    assert.equal(received.has('/blocked.js'), true);
    adBlocker.destroy();
    clearTimeout(deadline);
    console.log('ok: Manifest V2 extensions block, change and watch requests, script tabs and reach their legacy APIs');
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

registerBeforeQuit(() => {
  for (const window of windows) if (!window.isDestroyed()) window.destroy();
  server.close();
  server.closeAllConnections();
});
registerWillQuit(() => removeDirectory(profile));
