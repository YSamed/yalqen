import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import channels from '../../dist/shared/extension-bridge.js';

const { ExtensionBridgeChannel } = channels;
const source = readFileSync(new URL('../../dist/preload/extension-apis.js', import.meta.url), 'utf8');

function load(manifest) {
  const chrome = { tabs: {}, runtime: { id: 'fixture', getManifest: () => manifest } };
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
      return 'result';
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

test('the installer leaves permission-dependent APIs absent on both namespaces', () => {
  const { chrome, browser } = load({});
  for (const api of [chrome, browser]) {
    for (const key of ['bookmarks', 'cookies', 'tabGroups', 'sidePanel', 'history', 'notifications', 'debugger'])
      assert.equal(api[key], undefined, key);
    assert.equal(api.runtime.connectNative, undefined);
  }
});
