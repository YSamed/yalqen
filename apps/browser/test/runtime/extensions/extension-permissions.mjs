import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, BrowserWindow, session, webContents } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../../dist/main/extensions/extension-bridge.js';
import extensionPopup from '../../../dist/main/extensions/extension-popup.js';
import extensions from '../../../dist/main/extensions/extensions.js';
import permissionRequests from '../../../dist/main/extensions/extension-permission-requests.js';
import channels from '../../../dist/shared/extension-bridge.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-permissions-')));
app.setPath('userData', path.join(profile, 'profile'));
const windows = [];
const deadline = setTimeout(() => app.exit(1), 60000);
const server = http.createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html');
  response.end('<title>Site</title>');
});
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});
async function eventually(predicate, message) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 8000) throw Error(`Extension permission test timeout: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const WORKER = `let noted = Promise.resolve();
const note = (name, details) => (noted = noted.then(async () => {
  const { events = [] } = await chrome.storage.local.get('events');
  await chrome.storage.local.set({ events: [...events, [name, details]] });
}));
chrome.runtime.onInstalled.addListener(() => chrome.contextMenus.create({ id: 'ask', title: 'Ask', contexts: ['page'] }));
chrome.permissions.onAdded.addListener((details) => note('added', details));
chrome.permissions.onRemoved.addListener((details) => note('removed', details));
chrome.contextMenus.onClicked.addListener(async () => note('worker', await chrome.permissions.request({ permissions: ['topSites'] })));
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  const answer = message.contains
    ? chrome.permissions.contains(message.contains).then((has) => [has, typeof chrome.bookmarks])
    : message.request
      ? chrome.permissions.request(message.request)
      : chrome.scripting.registerContentScripts([{ id: 'mark', matches: [message.register], js: ['mark.js'] }]).then(() => 'registered');
  answer.then(reply, (error) => reply('error:' + error.message));
  return true;
});`;

// What extensions do with a yes: save the choice, and let the worker register scripts for the new site.
const PAGE = `globalThis.opened = Math.random();
globalThis.enable = async (wanted, site) => {
  globalThis.answer = await chrome.permissions.request(wanted).catch((error) => 'error:' + error.message);
  if (globalThis.answer !== true) return;
  globalThis.workerAtOnce = await chrome.runtime.sendMessage({ contains: wanted });
  await chrome.storage.local.set({ enabled: true });
  await chrome.runtime.sendMessage({ register: site });
};`;

// A call for each API that the page prepares before the user grants it.
const OPTIONAL_CALLS = {
  bookmarks: 'bookmarks.getTree()',
  browsingData: 'browsingData.removeCache({})',
  cookies: 'cookies.getAll({})',
  downloads: 'downloads.search({})',
  history: "history.search({ text: '' })",
  identity: "identity.launchWebAuthFlow({ url: 'https://a.test' })",
  nativeMessaging: "runtime.sendNativeMessage('test.host', {})",
  notifications: 'notifications.getAll()',
  pageCapture: 'pageCapture.saveAsMHTML({ tabId: 1 })',
  readingList: 'readingList.query({})',
  search: "search.query({ text: 'a' })",
  sessions: 'sessions.getRecentlyClosed()',
  sidePanel: 'sidePanel.getOptions({})',
  tabCapture: 'tabCapture.getMediaStreamId({})',
  tabGroups: 'tabGroups.query({})',
  topSites: 'topSites.get()',
  webNavigation: 'webNavigation.getAllFrames({ tabId: 1 })',
};

const manifest = {
  manifest_version: 3,
  name: 'Later permissions',
  version: '1.0',
  background: { service_worker: 'worker.js' },
  permissions: ['storage', 'scripting', 'contextMenus'],
  optional_permissions: Object.keys(OPTIONAL_CALLS),
  optional_host_permissions: ['http://*/*'],
};

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const site = `http://127.0.0.1:${server.address().port}/`;
    const source = path.join(profile, 'source');
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, 'manifest.json'), JSON.stringify(manifest));
    fs.writeFileSync(path.join(source, 'worker.js'), WORKER);
    fs.writeFileSync(path.join(source, 'page.js'), PAGE);
    fs.writeFileSync(path.join(source, 'page.html'), '<title>Options</title><script src="page.js"></script>');
    fs.writeFileSync(path.join(source, 'mark.js'), 'document.documentElement.dataset.mark = "yes";');

    const browsing = session.fromPartition('persist:extension-permissions');
    const bridge = new extensionBridge.ExtensionBridge(
      browsing,
      {
        open: () => null,
        close: () => false,
        isTab: () => false,
        viewType: () => null,
        windowId: () => -1,
        isActive: () => false,
        windows: () => [{ id: 1, focused: true }],
        closeSidePanel: () => {},
      },
      path.resolve(import.meta.dirname, '../../../dist/preload/extension-apis.js'),
    );
    const newManager = () => new extensions.ExtensionManager(path.join(profile, 'profile'), browsing, () => {});
    let manager = newManager();
    const popup = new extensionPopup.ExtensionPopup();
    const questions = [];
    let answer = async () => false;
    bridge.attachPermissions(
      new permissionRequests.ExtensionPermissionRequests({
        extensions: {
          list: () => manager.list(),
          missingPermissions: (...args) => manager.missingPermissions(...args),
          removablePermissions: (...args) => manager.removablePermissions(...args),
          saveGranted: (...args) => manager.saveGranted(...args),
        },
        confirm: (request, contents) =>
          popup.stayOpen(contents, () => {
            questions.push(request);
            return answer(contents);
          }),
        changed: (...args) => bridge.permissionsChanged(...args),
        reload: (id, added) => bridge.reload(id, added, () => manager.reload(id)),
      }),
    );
    assert.equal(await manager.install(source), null);
    const { id } = manager.list()[0];
    bridge.dispatchInstalled(id, { reason: 'install' });

    const open = async (url) => {
      const window = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
      windows.push(window);
      await window.loadURL(url);
      return window.webContents;
    };
    const page = await open(`chrome-extension://${id}/page.html`);
    const run = (code, { clicked = true, contents = page } = {}) =>
      contents.executeJavaScript(code, clicked).catch((error) => `error:${error.message}`);
    const wanted = { permissions: ['bookmarks'], origins: ['http://127.0.0.1/*'] };
    const enable = `enable(${JSON.stringify(wanted)}, 'http://127.0.0.1/*')`;
    const contains = (query = wanted) => run(`chrome.permissions.contains(${JSON.stringify(query)})`);
    const workerContains = async (query = wanted) =>
      (await run(`chrome.runtime.sendMessage(${JSON.stringify({ contains: query })})`))[0];
    const events = async () => (await run(`chrome.storage.local.get('events')`)).events ?? [];
    const readsSite = () => run(`fetch(${JSON.stringify(site)}).then(() => true, () => false)`);
    const reloadsAfter = async (action) => {
      const before = await run('opened');
      await action();
      await eventually(async () => ![before, undefined].includes(await run('globalThis.opened')), 'the page reloads');
      await eventually(
        async () => (await run('typeof chrome.permissions?.contains')) === 'function',
        'its APIs are back',
      );
    };
    const menu = () =>
      bridge.menuItems(page, {
        pageURL: site,
        frameURL: '',
        linkURL: '',
        srcURL: '',
        mediaType: 'none',
        selectionText: '',
      });
    await eventually(() => menu().length === 1, 'the menu is there');

    // Hiding an API is no protection: the browser refuses its calls until the user grants it.
    const tricked = await open(page.getURL());
    tricked.send(channels.ExtensionBridgeChannel.event, 'permissions.granted', [Object.keys(OPTIONAL_CALLS)]);
    await eventually(
      async () => (await run('typeof chrome.bookmarks', { contents: tricked })) === 'object',
      'the page sees what was hidden',
    );
    for (const [name, call] of Object.entries(OPTIONAL_CALLS))
      assert.match(await run(`chrome.${call}`, { contents: tricked }), /missing .*permission|permission is/i, name);
    tricked.close();

    // Nothing is granted without a click, outside the optional lists, or against the user.
    assert.match(
      await run(`chrome.permissions.request(${JSON.stringify(wanted)})`, { clicked: false }),
      /user gesture/,
    );
    assert.match(await run(`chrome.runtime.sendMessage(${JSON.stringify({ request: wanted })})`), /user gesture/);
    assert.match(
      await run(`chrome.permissions.request({ permissions: ['management'] })`),
      /Only permissions specified/,
    );
    assert.match(await run(`chrome.permissions.request({ origins: ['https://bank.test/*'] })`), /Only permissions/);
    assert.equal(questions.length, 0);
    assert.equal(await run('typeof chrome.bookmarks'), 'undefined');
    await run(enable);
    assert.equal(await run('answer'), false);
    assert.equal(questions.length, 1);
    assert.match(questions[0].title, /Later permissions/);
    assert.deepEqual(questions[0].items, ['Read and change your data on 127.0.0.1', 'Read and change your bookmarks']);
    assert.deepEqual([await contains(), await workerContains(), await readsSite()], [false, false, false]);

    // A yes answers true at once, lets the page save the choice, and then works everywhere.
    answer = async () => true;
    await reloadsAfter(async () => {
      await run(enable);
      assert.equal(await run('answer'), true);
      assert.deepEqual([await contains(), await workerContains()], [true, true], 'known before the reload');
      assert.equal(await run('typeof chrome.bookmarks'), 'object', 'the page can use the new API at once');
      assert.deepEqual(await run('workerAtOnce'), [true, 'object'], 'so can the worker that the page tells next');
    });
    assert.deepEqual([await contains(), await workerContains(), await readsSite()], [true, true, true]);
    assert.equal((await run(`chrome.storage.local.get('enabled')`)).enabled, true);
    assert.equal(await run('typeof chrome.bookmarks.getTree'), 'function');
    const sitePage = await open(site);
    assert.equal(await run('document.documentElement.dataset.mark', { contents: sitePage }), 'yes');
    await eventually(async () => (await events()).length === 1, 'the worker hears of the grant');
    assert.deepEqual(await events(), [['added', wanted]]);
    assert.equal(menu().length, 1, 'a menu made at the install survives the reload');
    const own = await run('chrome.runtime.getManifest()');
    assert.deepEqual([own.permissions, own.host_permissions ?? []], [manifest.permissions, []]);
    assert.equal('yalqen_granted' in own, false);
    const all = await run('chrome.permissions.getAll()');
    assert.deepEqual(all, { permissions: [...manifest.permissions, 'bookmarks'], origins: wanted.origins });
    await run(enable);
    assert.equal(await run('answer'), true);
    assert.equal(questions.length, 2, 'what is granted is not asked for again');

    // A popup stays open under its question, although that takes the focus from it.
    const window = new BaseWindow({ show: false, width: 800, height: 600 });
    windows.push(window);
    popup.open({
      window,
      session: browsing,
      url: `chrome-extension://${id}/page.html?popup`,
      anchor: { x: 700, y: 10, width: 20, height: 20 },
      onOpenUrl: () => {},
    });
    const popupContents = await new Promise((resolve) => {
      const find = () => webContents.getAllWebContents().find((contents) => contents.getURL().endsWith('?popup'));
      void eventually(() => find() && !find().isLoading(), 'the popup opens').then(() => resolve(find()));
    });
    answer = async (contents) => {
      contents.emit('blur');
      return true;
    };
    await reloadsAfter(async () => {
      await run(`enable({ permissions: ['history'] }, 'http://127.0.0.1/*')`, { contents: popupContents });
      assert.equal(popupContents.isDestroyed(), false);
      assert.equal(await run('answer', { contents: popupContents }), true);
      popupContents.emit('blur');
      await eventually(() => popupContents.isDestroyed(), 'a popup without a question closes on blur');
    });

    // A worker asks after a click on its menu.
    answer = async () => true;
    const workerAnswer = async () => (await events()).find(([name]) => name === 'worker');
    await reloadsAfter(async () => {
      menu()[0].click();
      await eventually(workerAnswer, 'the worker gets its answer');
      assert.deepEqual(await workerAnswer(), ['worker', true]);
    });
    assert.equal(await run('typeof chrome.topSites'), 'object');

    // The user's site access stays in charge of granted hosts.
    const asked = questions.length;
    assert.equal(await manager.setAccess(source, { mode: 'sites', sites: ['http://other.test'] }), null);
    await page.loadURL(page.getURL());
    assert.deepEqual([await contains(), await contains({ permissions: ['bookmarks'] })], [false, true]);
    await run(enable);
    assert.equal(await run('answer'), false);
    assert.equal(questions.length, asked, 'a site that the user holds back is not asked for');
    assert.equal(await readsSite(), false);
    assert.equal(await manager.setAccess(source, { mode: 'all', sites: [] }), null);
    await page.loadURL(page.getURL());
    assert.deepEqual([await contains(), await readsSite()], [true, true]);

    // A restart keeps what was granted.
    manager.saveNow();
    browsing.extensions.removeExtension(id);
    manager = newManager();
    await manager.loadAll();
    await page.loadURL(page.getURL());
    await run(enable);
    assert.equal(await run('answer'), true);
    assert.equal(questions.length, asked);
    assert.deepEqual([await contains(), await workerContains(), await readsSite()], [true, true, true]);

    // An extension gives back what it got later, and only that.
    assert.match(await run(`chrome.permissions.remove({ permissions: ['storage'] })`), /cannot remove required/);
    const removals = async () => (await events()).filter(([name]) => name === 'removed');
    await reloadsAfter(async () => {
      assert.equal(await run(`chrome.permissions.remove(${JSON.stringify(wanted)})`), true);
      assert.deepEqual([await contains(), await workerContains()], [false, false]);
      assert.deepEqual(await removals(), [['removed', wanted]], 'the worker that knows its setup hears of it');
    });
    assert.deepEqual([await contains(), await workerContains(), await readsSite()], [false, false, false]);
    assert.equal(await run('typeof chrome.bookmarks'), 'undefined');
    assert.equal((await removals()).length, 1);

    console.log('PASS: extensions ask for optional permissions later');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  server.close();
  for (const window of windows) if (!window.isDestroyed()) window.destroy();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
