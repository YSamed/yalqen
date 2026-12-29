import assert from 'node:assert/strict';
import { test } from 'node:test';
import pins from '../../dist/shared/extension-pins.js';
import actionMenu from '../../dist/main/extensions/action-menu.js';

const { SIDEBAR_EXTENSION_SLOTS, sanitizeExtensionPins, splitExtensionPins, toggleExtensionPin } = pins;
const { extensionPinsMenuTemplate, extensionsMenuTemplate } = actionMenu;

test('up to two pinned extensions get buttons, and more go behind a third one', () => {
  assert.equal(SIDEBAR_EXTENSION_SLOTS, 2);
  assert.deepEqual(splitExtensionPins([]), { shown: [], overflow: [] });
  assert.deepEqual(splitExtensionPins(['a']), { shown: ['a'], overflow: [] });
  assert.deepEqual(splitExtensionPins(['a', 'b']), { shown: ['a', 'b'], overflow: [] });
  assert.deepEqual(splitExtensionPins(['a', 'b', 'c', 'd']), { shown: ['a', 'b'], overflow: ['c', 'd'] });
});

test('pins toggle in order and only keep valid, unique extension ids', () => {
  assert.deepEqual(toggleExtensionPin(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleExtensionPin(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(sanitizeExtensionPins(['abc', 'abc', 7, 'Bad Id', '', 'x'.repeat(65), 'def']), ['abc', 'def']);
  assert.deepEqual(sanitizeExtensionPins('abc'), []);
});

const actions = [
  { id: 'bbb', title: 'Beta', icon: null, popupUrl: 'chrome-extension://bbb/p.html', optionsUrl: null },
  { id: 'aaa', title: 'Alfa', icon: null, popupUrl: 'chrome-extension://aaa/p.html', optionsUrl: null },
  { title: 'No id', icon: null, popupUrl: null, optionsUrl: null },
];

test('the right-click menu lists each extension with a check when it is pinned', () => {
  const toggled = [];
  const items = extensionPinsMenuTemplate(actions, new Set(['bbb']), (id) => toggled.push(id));
  assert.equal(items[0].enabled, false);
  const rows = items.slice(1);
  assert.deepEqual(
    rows.map((item) => [item.label, item.type, item.checked]),
    [
      ['Alfa', 'checkbox', false],
      ['Beta', 'checkbox', true],
    ],
  );
  rows[0].click();
  rows[1].click();
  assert.deepEqual(toggled, ['aaa', 'bbb']);
  const empty = extensionPinsMenuTemplate([], new Set(), () => {});
  assert.equal(empty.length, 2);
  assert.equal(empty[1].enabled, false);
});

test('the left-click extensions menu has no pin items', () => {
  const handlers = { openPopup() {}, openOptions() {}, openStore() {}, manage() {} };
  assert.equal(extensionsMenuTemplate(actions, handlers).filter((item) => item.type === 'checkbox').length, 0);
});
