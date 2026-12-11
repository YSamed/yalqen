import assert from 'node:assert/strict';
import { test } from 'node:test';
import shared from '../../../dist/main/tabs/shared-tabs.js';
import tabs from '../../../dist/main/tabs/tabs.js';

const { SharedTabs, mirrorDelta, mirrorOrder, unionState } = shared;

function windows(...lists) {
  const managers = [];
  const sync = new SharedTabs(
    () => managers,
    () => true,
  );
  for (const ids of lists) {
    const manager = new tabs.TabManager({
      window: { contentView: { removeChildView() {} } },
      freezeBackground: () => false,
      onChange: (persist) => persist && sync.changed(manager),
      sharedActivity: (link) => sync.activityOf(manager, link),
      onPrivateEnded() {},
      onHtmlFullScreenChange() {},
      closed: [],
    });
    for (const id of ids) manager.tabs.push(manager.createRecord({ id, url: `https://${id}.example/`, title: id }));
    manager.activeId = ids[0];
    managers.push(manager);
  }
  return { managers, sync };
}

const links = (manager) => manager.tabs.map((tab) => tab.link);
const urls = (manager) => manager.tabs.map((tab) => tab.url);

test('the delta holds only what a window added or removed since it last synced', () => {
  const state = { tabs: [{ link: 'a' }, { link: 'c' }], groupParents: {} };
  const { added, removed } = mirrorDelta(new Set(['a', 'b']), state);
  assert.deepEqual([...added], ['c']);
  assert.deepEqual([...removed], ['b']);
});

test('shared tabs take the source order and the rest keep their slots', () => {
  const order = mirrorOrder(['x', 'a', 'b', 'y', 'c'], (item) => item, ['c', 'a', 'b']);
  assert.deepEqual(order, ['x', 'c', 'a', 'y', 'b']);
});

test('the union keeps every tab once', () => {
  const tab = (link) => ({ link });
  const state = unionState([
    { tabs: [tab('a'), tab('b')], groupParents: {} },
    { tabs: [tab('b'), tab('c')], groupParents: {} },
  ]);
  assert.deepEqual(
    state.tabs.map((item) => item.link),
    ['a', 'b', 'c'],
  );
});

test('turning it on merges the windows without losing a tab', () => {
  const { managers, sync } = windows(['a', 'b'], ['c']);
  sync.join();
  for (const manager of managers) assert.deepEqual(links(manager).sort(), ['a', 'b', 'c']);
  const copy = managers[1].tabs.find((tab) => tab.link === 'a');
  assert.notEqual(copy.id, 'a');
  assert.equal(copy.view, null);
});

test('opening, pinning, moving and closing in one window shows in the other', () => {
  const { managers, sync } = windows(['a', 'b', 'c'], ['s']);
  const [first, second] = managers;
  sync.join();

  first.tabs.push(first.createRecord({ id: 'd', url: 'https://d.example/', title: 'd' }));
  first.changed(true);
  sync.flush();
  assert.deepEqual(urls(second), urls(first));

  first.togglePin('c');
  sync.flush();
  assert.equal(second.tabs.find((tab) => tab.link === 'c').pinnedUrl, 'https://c.example/');

  first.move('d', 1);
  sync.flush();
  assert.deepEqual(links(second), links(first));

  first.close('b');
  sync.flush();
  assert.deepEqual(links(second), links(first));
  assert.equal(second.options.closed.length, 0);
});

test('a folder change follows to the other window', () => {
  const { managers, sync } = windows(['a', 'b'], ['s']);
  const [first, second] = managers;
  sync.join();
  first.setTabGroup('b', 'Work');
  sync.flush();
  assert.equal(second.tabs.find((tab) => tab.link === 'b').group, 'Work');
});

test('a close not yet sent from one window is not undone by the other', () => {
  const { managers, sync } = windows(['a', 'b', 'c'], ['s']);
  const [first, second] = managers;
  sync.join();
  const copy = second.tabs.find((tab) => tab.link === 'c');
  second.close(copy.id);
  first.tabs.push(first.createRecord({ id: 'd', url: 'https://d.example/', title: 'd' }));
  first.changed(true);
  sync.flush();
  assert.deepEqual(links(first), ['a', 'b', 's', 'd']);
  assert.deepEqual(links(second), ['a', 'b', 's', 'd']);
});

test('blank new tabs, private tabs and opened favorites stay in their window', () => {
  const { managers, sync } = windows(['a'], ['s']);
  const [first, second] = managers;
  sync.join();
  first.tabs.push(first.createRecord({ id: 'blank', url: 'yalqen://newtab/', title: 'New tab' }));
  first.tabs.push(first.createRecord({ id: 'secret', url: 'https://secret.example/' }, true));
  first.tabs.push(first.createRecord({ id: 'fav', url: 'https://fav.example/' }));
  first.favoriteTabs.set('https://fav.example/', 'fav');
  first.changed(true);
  sync.flush();
  assert.deepEqual(links(second), ['a', 's']);
});

test('a tab in use in one window is not archived from another', () => {
  const { managers, sync } = windows(['a', 'b'], ['x']);
  const [first, second] = managers;
  sync.join();
  const old = Date.now() - 48 * 3_600_000;
  for (const tab of second.tabs) tab.inactiveSince = old;
  first.tabs.find((tab) => tab.id === 'b').inactiveSince = old;
  second.activeId = second.tabs.find((tab) => tab.link === 'x').id;
  assert.equal(second.archiveInactive(Date.now(), 24), 1);
  assert.deepEqual(
    second.tabs.map((tab) => tab.link),
    ['a', 'x'],
  );
});

test('the shared link stays out of closed tabs and duplicates', () => {
  const { managers } = windows(['a']);
  const [manager] = managers;
  const saved = manager.toSavedWindow();
  assert.equal(saved.tabs[0].link, 'a');
  manager.importIntoSpace(saved, '');
  const [, imported] = manager.tabs;
  assert.notEqual(imported.link, 'a');
});

test('a blank tab starts showing in other windows once it leaves the new tab page', () => {
  const { managers, sync } = windows(['a'], ['s']);
  const [first, second] = managers;
  sync.join();
  const blank = first.createRecord({ id: 'blank', url: 'yalqen://newtab/', title: 'New tab' });
  first.tabs.push(blank);
  first.changed(true);
  sync.flush();
  assert.equal(second.tabs.length, 2);
  blank.url = 'https://typed.example/';
  first.changed('lazy');
  sync.flush();
  assert.ok(second.tabs.some((tab) => tab.url === 'https://typed.example/'));
});

test('a copy with unsaved input survives a close in another window and stays local', () => {
  const { managers, sync } = windows(['a', 'b'], ['s']);
  const [first, second] = managers;
  sync.join();
  const copy = second.tabs.find((tab) => tab.link === 'b');
  copy.view = { webContents: { isDestroyed: () => false } };
  copy.edited = true;
  first.close('b');
  sync.flush();
  assert.ok(second.tabs.includes(copy));
  second.changed(true);
  sync.flush();
  assert.ok(!first.tabs.some((tab) => tab.link === 'b'));
});
