import assert from 'node:assert/strict';
import { test } from 'node:test';
import tabs from '../../../dist/main/tabs/tabs.js';

function fixture(options = {}) {
  const manager = new tabs.TabManager({
    window: {},
    closed: [],
    freezeBackground: () => false,
    onChange() {},
    ...options,
  });
  for (const id of ['a', 'other', 'b', 'c', 'd']) {
    const space = id === 'other' ? 'elsewhere' : manager.activeSpaceId;
    manager.tabs.push(manager.createRecord({ id, space, url: 'https://' + id + '.example/' }));
  }
  manager.activeId = 'a';
  manager.activate = (id) => {
    manager.activeId = id;
  };
  return manager;
}

test('moving a range keeps other spaces in their slots and follows the latest selection', () => {
  const manager = fixture();
  manager.selectTab('b', 'range');
  manager.move('a', 3);
  assert.deepEqual(
    manager.tabs.map(({ id }) => id),
    ['c', 'other', 'd', 'a', 'b'],
  );
  assert.deepEqual(manager.selectedTabIds, ['a', 'b']);
  manager.clearSelection();
  manager.move('b', 0);
  assert.deepEqual(
    manager.tabs.map(({ id }) => id),
    ['b', 'other', 'c', 'd', 'a'],
  );
});

test('moving a mixed selection cannot drag a pinned launcher into ordinary tabs', () => {
  const manager = fixture();
  const pin = manager.tabs[0];
  pin.pinnedUrl = pin.url;
  manager.selectTab('b', 'range');
  assert.deepEqual(manager.selectedTabIds, ['a', 'b']);
  manager.move('b', 3);
  assert.deepEqual(
    manager.tabs.map(({ id }) => id),
    ['a', 'other', 'b', 'c', 'd'],
  );
});

test('relative and recent shortcuts wrap within the active space and skip removed rows', () => {
  const manager = fixture();
  manager.selectRelative(-1);
  assert.equal(manager.activeTabId, 'd');
  manager.selectRelative(1);
  assert.equal(manager.activeTabId, 'a');
  manager.selectRecent(1);
  assert.equal(manager.activeTabId, 'b');
  manager.tabs.splice(
    manager.tabs.findIndex(({ id }) => id === 'c'),
    1,
  );
  manager.selectRecent(-1);
  assert.equal(manager.activeTabId, 'd');
});

test('an open pinned tab that shows only at the top has no row, number or place in a range', () => {
  let tilesOnly = false;
  const manager = fixture({ pinnedTilesOnly: () => tilesOnly });
  const pin = manager.find('b');
  pin.pinnedUrl = pin.url;
  manager.openedPinned.set('b', 'a');
  const rows = () => manager.order.rows().map(({ id }) => id);
  assert.deepEqual(rows(), ['a', 'b', 'c', 'd']);
  tilesOnly = true;
  assert.deepEqual(rows(), ['a', 'c', 'd']);
  manager.selectByIndex(1);
  assert.equal(manager.activeTabId, 'c');
  manager.selectTab('a', 'range');
  assert.deepEqual(manager.selectedTabIds, ['a', 'c']);
  manager.selectRecent(1);
  manager.selectRecent(1);
  assert.equal(manager.activeTabId, 'b');
  pin.group = 'Work';
  assert.deepEqual(rows(), ['a', 'c', 'd', 'b']);
});
