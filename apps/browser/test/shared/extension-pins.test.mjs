import assert from 'node:assert/strict';
import { test } from 'node:test';
import pins from '../../dist/shared/extension-pins.js';
import actionMenu from '../../dist/main/extensions/action-menu.js';

const { pinExtensionFirst, sanitizeExtensionPins, splitExtensionPins, toggleExtensionPin } = pins;
const { extensionPinsMenuTemplate, extensionsMenuTemplate } = actionMenu;

test('pins fill the free slots, and the last slot opens the ones that do not fit', () => {
  assert.deepEqual(splitExtensionPins([], 3), { shown: [], overflow: [] });
  assert.deepEqual(splitExtensionPins(['a', 'b'], 2), { shown: ['a', 'b'], overflow: [] });
  assert.deepEqual(splitExtensionPins(['a', 'b', 'c', 'd'], 3), { shown: ['a', 'b'], overflow: ['c', 'd'] });
  for (const slots of [1, 0, -2])
    assert.deepEqual(splitExtensionPins(['a', 'b'], slots), { shown: ['a'], overflow: [] });
});

test('pins toggle in order and only keep valid, unique extension ids', () => {
  assert.deepEqual(toggleExtensionPin(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleExtensionPin(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(sanitizeExtensionPins(['abc', 'abc', 7, 'Bad Id', '', 'x'.repeat(65), 'def']), ['abc', 'def']);
  assert.deepEqual(sanitizeExtensionPins('abc'), []);
});

test('a dropped extension becomes the first pin, and an old pin moves', () => {
  assert.deepEqual(pinExtensionFirst([], 'a'), ['a']);
  assert.deepEqual(pinExtensionFirst(['a', 'b'], 'c'), ['c', 'a', 'b']);
  assert.deepEqual(pinExtensionFirst(['a', 'b'], 'b'), ['b', 'a']);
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
