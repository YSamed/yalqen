import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import tabs from '../../../dist/main/tabs/tabs.js';
import tabTypes from '../../../dist/shared/tab-types.js';

const { TabManager } = tabs;
const { NEW_TAB_URL } = tabTypes;

function fixture({ mayFocus = true } = {}) {
  const focused = [];
  const manager = new TabManager({
    isBookmarked: () => false,
    hasCertificateException: () => false,
    translation: () => ({ enabled: false, language: 'en' }),
    upgradeHttp: () => null,
    onChange() {},
    closed: [],
    mayFocusPage: () => mayFocus,
  });
  manager.showVisible = function () {
    for (const id of this.visibleIds()) {
      const tab = this.find(id);
      if (tab.view) continue;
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
      this.listenForPageChrome(tab, tab.view, (event, listener) => contents.on(event, listener));
    }
  };
  return { manager, focused };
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

test('a new tab does not take focus while the window says no', () => {
  const { manager, focused } = fixture({ mayFocus: false });
  const id = manager.open(NEW_TAB_URL);
  domReady(manager, id);
  assert.deepEqual(focused, []);
});
