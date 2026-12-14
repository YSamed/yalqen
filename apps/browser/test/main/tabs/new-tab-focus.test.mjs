import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import tabs from '../../../dist/main/tabs/tabs.js';
import tabListeners from '../../../dist/main/tabs/tab-listeners.js';
import tabTypes from '../../../dist/shared/tab-types.js';

const { TabManager } = tabs;
const { listenForPageChrome } = tabListeners;
const { NEW_TAB_URL } = tabTypes;

function fixture() {
  const focused = [];
  const window = { focused: true, barOpen: false, isFocused: () => window.focused };
  const manager = new TabManager({
    isBookmarked: () => false,
    hasCertificateException: () => false,
    translation: () => ({ enabled: false, language: 'en' }),
    upgradeHttp: () => null,
    onChange() {},
    closed: [],
    window,
    mayFocusPage: () => !window.barOpen,
  });
  manager.ensureLive = function (tab) {
    if (tab.view) return tab.view;
    const contents = new EventEmitter();
    Object.assign(contents, {
      isDestroyed: () => false,
      getURL: () => tab.url,
      insertCSS: async () => {},
      focus() {},
      send() {},
      executeJavaScript: async (code) => {
        if (code.includes("getElementById('q')")) focused.push(tab.id);
      },
    });
    tab.view = { webContents: contents };
    listenForPageChrome(this.listenerContext(), tab, tab.view, (event, listener) => contents.on(event, listener));
    return tab.view;
  };
  manager.showVisible = function () {
    for (const id of this.visibleIds()) this.ensureLive(this.find(id));
  };
  return { manager, focused, window };
}

const domReady = (manager, id) => manager.find(id).view.webContents.emit('dom-ready');

test('a fresh new tab focuses its search field once its page is ready', () => {
  const { manager, focused } = fixture();
  const id = manager.open(NEW_TAB_URL);
  domReady(manager, id);
  assert.deepEqual(focused, [id]);
});

test('reloading a new tab does not take focus again', () => {
  const { manager, focused } = fixture();
  const id = manager.open(NEW_TAB_URL);
  domReady(manager, id);
  domReady(manager, id);
  assert.deepEqual(focused, [id]);
});

test('a new tab that is no longer active does not take focus', () => {
  const { manager, focused } = fixture();
  const first = manager.open(NEW_TAB_URL);
  manager.open('https://example.com/');
  domReady(manager, first);
  assert.deepEqual(focused, []);
});

test('a new tab loaded while its window was hidden focuses once the window gains focus', () => {
  const { manager, focused, window } = fixture();
  window.focused = false;
  const id = manager.open(NEW_TAB_URL);
  domReady(manager, id);
  assert.deepEqual(focused, []);
  window.focused = true;
  manager.focusPendingSearch();
  manager.focusPendingSearch();
  assert.deepEqual(focused, [id]);
});

test('a window focus does not reach back to a new tab the user has left', () => {
  const { manager, focused, window } = fixture();
  window.focused = false;
  const id = manager.open(NEW_TAB_URL);
  domReady(manager, id);
  window.focused = true;
  manager.open('https://example.com/');
  manager.activate(id);
  manager.focusPendingSearch();
  assert.deepEqual(focused, []);
});

test('switching to a restored new tab that is not loaded yet focuses its search field', () => {
  const { manager, focused } = fixture();
  manager.open('https://example.com/');
  const restored = manager.createRecord({ id: 'restored', url: NEW_TAB_URL });
  manager.tabs.push(restored);
  manager.activate(restored.id);
  domReady(manager, restored.id);
  assert.deepEqual(focused, [restored.id]);
});

test('switching back to a loaded new tab leaves its focus to the page', () => {
  const { manager, focused } = fixture();
  const id = manager.open(NEW_TAB_URL);
  domReady(manager, id);
  manager.open('https://example.com/');
  manager.activate(id);
  domReady(manager, id);
  assert.deepEqual(focused, [id]);
});

test('a new tab that loads behind an open bar does not take focus on a later window focus', () => {
  const { manager, focused, window } = fixture();
  window.barOpen = true;
  const id = manager.open(NEW_TAB_URL);
  domReady(manager, id);
  window.barOpen = false;
  manager.focusActive();
  manager.focusPendingSearch();
  assert.deepEqual(focused, []);
});

test('a new tab opened in a split focuses its search field once its page is ready', () => {
  const { manager, focused } = fixture();
  manager.open('https://example.com/');
  manager.splitWithNewTab();
  const id = manager.activeTabId;
  domReady(manager, id);
  assert.deepEqual(focused, [id]);
});
