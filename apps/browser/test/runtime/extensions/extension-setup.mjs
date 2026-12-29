import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, Menu, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../../dist/main/extensions/extension-bridge.js';
import extensionMenus from '../../../dist/main/extensions/extension-menus.js';
import extensions from '../../../dist/main/extensions/extensions.js';
import installEvents from '../../../dist/main/extensions/install-events.js';
import extensionActions from '../../../dist/main/window/extension-actions.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-setup-')));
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
    if (Date.now() - start > 8000) throw Error(`Extension setup test timeout: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

// Sets itself up only when it is installed or updated, as Chrome's guide recommends for menus.
const WORKER = `let noted = Promise.resolve();
const note = (name, details) => (noted = noted.then(async () => {
  const { events = [] } = await chrome.storage.local.get('events');
  await chrome.storage.local.set({ events: [...events, [name, details]] });
}));
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'update') return chrome.contextMenus.create({ id: 'new', title: 'New', contexts: ['all'] });
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  chrome.contextMenus.create({ id: 'page', title: 'Page' });
  chrome.contextMenus.create({ id: 'button', type: 'checkbox', title: 'Button', contexts: ['action'] });
  chrome.contextMenus.create({ title: 'No id', contexts: ['all'] }, () => note('refused', chrome.runtime.lastError?.message));
});
chrome.contextMenus.onClicked.addListener((info, tab) => note('clicked', [info, tab?.url]));`;

const manifest = {
  manifest_version: 3,
  name: 'Setup',
  version: '1.0',
  background: { service_worker: 'worker.js' },
  action: {},
  permissions: ['activeTab', 'contextMenus', 'sidePanel', 'storage'],
  side_panel: { default_path: 'page.html' },
};

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const site = `http://127.0.0.1:${server.address().port}/`;
    const source = path.join(profile, 'source');
    fs.mkdirSync(source);
    const writeManifest = (version) =>
      fs.writeFileSync(path.join(source, 'manifest.json'), JSON.stringify({ ...manifest, version }));
    writeManifest('1.0');
    fs.writeFileSync(path.join(source, 'worker.js'), WORKER);
    fs.writeFileSync(path.join(source, 'page.html'), '<title>Page</title>');

    const browsing = session.fromPartition('persist:extension-setup');
    const open = async (url) => {
      const window = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
      windows.push(window);
      await window.loadURL(url);
      return window.webContents;
    };
    let tab = null;
    const bridge = new extensionBridge.ExtensionBridge(
      browsing,
      {
        open: () => null,
        close: () => false,
        isTab: (contents) => contents === tab,
        viewType: () => null,
        windowId: () => 1,
        isActive: () => true,
        windows: () => [{ id: 1, focused: true }],
        closeSidePanel: () => {},
        opensPanelOnAction: (extensionId) => manager.opensPanelOnAction(extensionId),
        setOpensPanelOnAction: (extensionId, opens) => manager.setOpensPanelOnAction(extensionId, opens),
      },
      path.resolve(import.meta.dirname, '../../../dist/preload/extension-apis.js'),
    );
    const file = path.join(profile, 'extension-menus.json');
    let menus = new extensionMenus.ExtensionMenus(file);
    bridge.attachMenus(menus);
    const installs = new installEvents.InstallEvents(browsing, path.join(profile, 'versions.json'), (id, details) =>
      bridge.dispatchInstalled(id, details),
    );
    const newManager = () =>
      new extensions.ExtensionManager(path.join(profile, 'profile'), browsing, () => {}, {
        removed: (extensionId) => {
          installs.forget(extensionId);
          menus.forget(extensionId);
        },
      });
    let manager = newManager();
    assert.equal(await manager.install(source), null);
    const { id } = manager.list()[0];
    tab = await open(site);

    const pageItems = () =>
      bridge.menuItems(tab, {
        pageURL: site,
        frameURL: '',
        linkURL: '',
        srcURL: '',
        mediaType: 'none',
        selectionText: '',
      });
    const shown = () => [pageItems(), bridge.buttonItems(id, tab)].map((items) => items.map(({ label }) => label));
    const own = [['Page'], ['Button']];
    const setUp = (message) => {
      assert.deepEqual(shown(), own, message);
      assert.equal(manager.actions()[0].sidePanelOnAction, true, message);
    };
    const events = async () => {
      const page = await open(`chrome-extension://${id}/page.html`);
      const saved = await page.executeJavaScript(`chrome.storage.local.get('events')`);
      return saved.events ?? [];
    };

    await eventually(async () => (await events()).length === 1, 'the worker sets itself up');
    setUp('after the install');
    assert.match((await events())[0].join(), /refused,.*id is required/, 'as in Chrome, an item needs an id');

    const buildMenu = Menu.buildFromTemplate;
    let template = [];
    Menu.buildFromTemplate = (items) => ((template = items), { popup: () => {} });
    const window = windows[0];
    new extensionActions.ExtensionActions(
      { window, tabs: { activeContents: () => tab, activeUrl: site } },
      {
        daily: browsing,
        extensions: manager,
        extensionBridge: bridge,
        settings: { get: () => ({ pinnedExtensions: [] }) },
      },
      () => null,
    ).openExtensionMenu(id, { x: 0, y: 0, width: 0, height: 0 });
    Menu.buildFromTemplate = buildMenu;
    assert.deepEqual(
      template.slice(0, 3).map(({ label, type }) => (type === 'separator' ? type : label)),
      ['Button', 'separator', 'Pin to the sidebar'],
      'the menu of its row starts with its own items',
    );

    // The click reaches the worker with the open tab, whose address activeTab lets it see.
    bridge.buttonItems(id, tab)[0].click();
    await eventually(async () => (await events()).length === 2, 'the worker hears of the click');
    const info = { menuItemId: 'button', editable: false, wasChecked: false, checked: true };
    assert.deepEqual((await events())[1], ['clicked', [info, site]]);

    // Nothing but the removal of the extension takes its setup away, and a new version only its menu.
    assert.equal(await manager.setAccess(source, { mode: 'click', sites: [] }), null);
    setUp('after a change of the site access');
    await manager.setEnabled(source, false);
    assert.deepEqual(shown(), [[], []], 'an extension that is off shows nothing');
    await manager.setEnabled(source, true);
    setUp('after it was off');

    const restart = async () => {
      manager.saveNow();
      menus.saveNow();
      browsing.extensions.removeExtension(id);
      menus = new extensionMenus.ExtensionMenus(file);
      bridge.attachMenus(menus);
      manager = newManager();
      await manager.loadAll();
    };
    await restart();
    setUp('after a restart');
    assert.equal(bridge.buttonItems(id, tab)[0].checked, true);
    pageItems()[0].click();
    await eventually(async () => (await events()).length === 3, 'the worker hears of a click after the restart');
    assert.equal((await events())[2][1][0].menuItemId, 'page');

    writeManifest('1.1');
    await restart();
    await eventually(() => shown().flat().includes('New'), 'the new version makes its menu');
    assert.deepEqual(shown(), [['New'], ['New']]);
    assert.equal(manager.actions()[0].sidePanelOnAction, true, 'after an update');

    // Also an extension that is off is forgotten, so it sets itself up again when the user installs it later.
    await manager.setEnabled(source, false);
    manager.remove(source);
    menus.saveNow();
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
    assert.equal(await manager.install(source), null);
    assert.equal(manager.opensPanelOnAction(id), false);
    await eventually(() => shown().flat().length === 2, 'the worker sets itself up after another install');
    setUp('after another install');

    console.log('PASS: what an extension sets up once lasts: its menus, and the side panel on its button');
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
