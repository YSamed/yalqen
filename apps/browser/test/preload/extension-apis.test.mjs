import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import channels from '../../dist/shared/extension-bridge.js';

const { ExtensionBridgeChannel } = channels;
const source = readFileSync(new URL('../../dist/preload/extension-apis.js', import.meta.url), 'utf8');

function load(manifest, answer = 'result') {
  const chrome = { tabs: {}, permissions: {}, runtime: { id: 'fixture', getManifest: () => manifest } };
  const browser = { tabs: {}, runtime: {} };
  const calls = [];
  let dispatch;
  const ipcRenderer = {
    on(channel, listener) {
      assert.equal(channel, ExtensionBridgeChannel.event);
      dispatch = (name, ...args) => listener({}, name, args);
    },
    async invoke(channel, ...args) {
      calls.push([channel, ...args]);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    send(channel) {
      assert.equal(channel, ExtensionBridgeChannel.subscribe);
      assert.equal(typeof chrome.tabs.query, 'function');
    },
  };
  const contextBridge = {
    executeInMainWorld({ func, args }) {
      // Electron serializes the function. Calling it directly would retain its preload closure.
      const install = vm.runInNewContext('(' + func.toString() + ')', { chrome, browser });
      install(...args);
    },
  };
  vm.runInNewContext(source, { require: () => ({ contextBridge, ipcRenderer }) });
  return { chrome, browser, calls, dispatch };
}

test('the serialized extension installer works without preload globals and mirrors callback and promise APIs', async () => {
  const { chrome, browser, calls, dispatch } = load({ permissions: ['bookmarks', 'tabGroups', 'sidePanel'] });
  assert.equal(browser.tabs.query, chrome.tabs.query);
  assert.equal(await browser.tabs.query({ active: true }), 'result');
  const bookmark = await new Promise((resolve) => chrome.bookmarks.get('folder', resolve));
  assert.equal(bookmark, 'result');
  assert.deepEqual(structuredClone(calls), [
    [ExtensionBridgeChannel.queryTabs, { active: true }],
    [ExtensionBridgeChannel.library, 'bookmarks', 'get', ['folder']],
  ]);
  assert.equal(typeof chrome.tabGroups.query, 'function');
  assert.equal(typeof browser.sidePanel.open, 'function');
  const ids = [];
  const listener = (id) => ids.push(id);
  chrome.tabs.onRemoved.addListener(listener);
  dispatch('tabs.onRemoved', 17);
  browser.tabs.onRemoved.removeListener(listener);
  dispatch('tabs.onRemoved', 18);
  assert.deepEqual(ids, [17]);
});

test('a callback learns of an error from chrome.runtime.lastError, only while it runs', async () => {
  const failure = "Error invoking remote method 'menus': Error: Cannot create item with duplicate id fill";
  const { chrome } = load({ permissions: ['contextMenus'] }, new Error(failure));
  const message = await new Promise((resolve) => {
    chrome.contextMenus.create({ id: 'fill', title: 'Fill' }, () => resolve(chrome.runtime.lastError?.message));
  });
  assert.equal(message, 'Cannot create item with duplicate id fill');
  assert.equal('lastError' in chrome.runtime, false);
  await assert.rejects(chrome.contextMenus.update('fill', { title: 'New' }), /duplicate id/);
});

test('the installer leaves permission-dependent APIs absent on both namespaces', () => {
  const { chrome, browser } = load({});
  for (const api of [chrome, browser]) {
    for (const key of ['bookmarks', 'cookies', 'tabGroups', 'sidePanel', 'history', 'notifications', 'debugger'])
      assert.equal(api[key], undefined, key);
    assert.equal(api.runtime.connectNative, undefined);
  }
});

test('the APIs of optional permissions appear once the user grants them, and no sooner', async () => {
  const optional_permissions = ['contextMenus', 'downloads', 'nativeMessaging', 'proxy', 'tabs'];
  const { chrome, browser, dispatch } = load({ permissions: ['bookmarks'], optional_permissions });
  const present = () =>
    [chrome, browser].map((api) => [
      ...['bookmarks', 'contextMenus', 'downloads', 'proxy'].filter((name) => name in api),
      ...['connectNative', 'sendNativeMessage'].filter((name) => name in api.runtime),
    ]);
  assert.deepEqual(present(), [['bookmarks'], ['bookmarks']]);
  dispatch('permissions.granted', ['bookmarks', 'contextMenus']);
  assert.deepEqual(present(), [
    ['bookmarks', 'contextMenus'],
    ['bookmarks', 'contextMenus'],
  ]);
  dispatch('permissions.granted', ['bookmarks', 'contextMenus', 'nativeMessaging', 'downloads', 'history']);
  assert.deepEqual(present()[0], ['bookmarks', 'contextMenus', 'downloads', 'connectNative', 'sendNativeMessage']);
  assert.equal(typeof chrome.downloads.onDeterminingFilename.addListener, 'function');
  assert.equal(chrome.history, undefined, 'a permission that the manifest does not list stays away');
});

test('a page that asks can use the new API as soon as it gets its answer', async () => {
  for (const answer of [true, false]) {
    const { chrome } = load({ optional_permissions: ['history', 'topSites'] }, answer);
    assert.equal(await chrome.permissions.request({ permissions: ['history'] }), answer);
    assert.deepEqual([typeof chrome.history, typeof chrome.topSites], [answer ? 'object' : 'undefined', 'undefined']);
  }
});
