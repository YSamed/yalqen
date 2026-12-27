import assert from 'node:assert/strict';
import { test } from 'node:test';
import shared from '../../../dist/main/tabs/shared-tabs.js';
import tabs from '../../../dist/main/tabs/tabs.js';

const { SharedTabs, mirrorDelta, mirrorOrder, unionState } = shared;

// Each list is one window; a leading * pins the tab.
function windows(...lists) {
  const managers = [];
  const sync = new SharedTabs(
    () => managers,
    () => true,
  );
  for (const names of lists) {
    const manager = new tabs.TabManager({
      window: { contentView: { removeChildView() {} } },
      freezeBackground: () => false,
      onChange: (persist) => persist && sync.changed(manager),
      sharedActivity: (link) => sync.activityOf(manager, link),
      sharesPins: () => true,
      onPrivateEnded() {},
      onHtmlFullScreenChange() {},
      closed: [],
    });
    for (const name of names) manager.tabs.push(record(manager, name));
    manager.activeId = manager.tabs[0].id;
    managers.push(manager);
  }
  return { managers, sync };
}

function record(manager, name) {
  const id = name.replace('*', '');
  const url = `https://${id}.example/`;
  return manager.createRecord({ id, url, title: id, ...(name.startsWith('*') && { pinnedUrl: url }) });
}

const links = (manager) => manager.tabs.map((tab) => tab.link);
const byLink = (manager, link) => manager.tabs.find((tab) => tab.link === link);
const openPage = () => ({ webContents: { isDestroyed: () => false } });

test('the delta holds only what a window added or removed since it last synced', () => {
  const state = { tabs: [{ link: 'a' }, { link: 'c' }], groupParents: {}, spaces: [] };
  const { added, removed } = mirrorDelta(new Set(['a', 'b']), state);
  assert.deepEqual([...added], ['c']);
  assert.deepEqual([...removed], ['b']);
});

test('shared tabs take the source order and the rest keep their slots', () => {
  const order = mirrorOrder(['x', 'a', 'b', 'y', 'c'], (item) => item, ['c', 'a', 'b']);
  assert.deepEqual(order, ['x', 'c', 'a', 'y', 'b']);
});

test('the union keeps every tab and opened space once', () => {
  const tab = (link) => ({ link });
  const state = unionState([
    { tabs: [tab('a'), tab('b')], groupParents: {}, spaces: [''] },
    { tabs: [tab('b'), tab('c')], groupParents: {}, spaces: ['', 'work'] },
  ]);
  assert.deepEqual(
    state.tabs.map((item) => item.link),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(state.spaces, ['', 'work']);
});

test('a window gets the pinned tabs of the others, closed, and none of their other tabs', () => {
  const { managers, sync } = windows(['*p', 'a', 'b'], ['*q', 'c']);
  const [first, second] = managers;
  sync.join();
  assert.deepEqual(links(first).sort(), ['a', 'b', 'p', 'q']);
  assert.deepEqual(links(second).sort(), ['c', 'p', 'q']);
  const copy = byLink(second, 'p');
  assert.notEqual(copy.id, 'p');
  assert.equal(copy.view, null);
});

test('opening, moving and closing an ordinary tab stays in its window', () => {
  const { managers, sync } = windows(['*p', 'a', 'b'], ['s']);
  const [first, second] = managers;
  sync.join();
  first.tabs.push(record(first, 'd'));
  first.changed(true);
  sync.flush();
  first.move('d', 1);
  sync.flush();
  first.close('b');
  sync.flush();
  assert.deepEqual(links(first), ['p', 'd', 'a']);
  assert.deepEqual(links(second).sort(), ['p', 's']);
});

test('pinning, reordering and unpinning in one window shows in the other', () => {
  const { managers, sync } = windows(['*p', '*q', 'a'], ['s']);
  const [first, second] = managers;
  sync.join();
  first.togglePin('a');
  sync.flush();
  assert.equal(byLink(second, 'a').pinnedUrl, 'https://a.example/');

  first.move('a', 0);
  sync.flush();
  assert.deepEqual(
    links(second).filter((link) => link !== 's'),
    ['a', 'p', 'q'],
  );

  first.togglePin('q');
  sync.flush();
  assert.equal(byLink(second, 'q'), undefined);
  assert.ok(byLink(first, 'q'), 'the unpinned tab stays where it was unpinned');
  assert.equal(second.options.closed.length, 0);
});

test('each window browses its own copy of a pinned tab', () => {
  const { managers, sync } = windows(['*p'], ['s']);
  const [first, second] = managers;
  byLink(first, 'p').url = 'https://p.example/deep';
  sync.join();
  assert.equal(byLink(second, 'p').url, 'https://p.example/');
  byLink(second, 'p').url = 'https://p.example/other';
  first.changed(true);
  sync.flush();
  assert.equal(byLink(first, 'p').url, 'https://p.example/deep');
  assert.equal(byLink(second, 'p').url, 'https://p.example/other');
});

test('a page open from a pin outlives the pin when another window removes it', () => {
  const { managers, sync } = windows(['*p', 'a'], ['s']);
  const [first, second] = managers;
  sync.join();
  const copy = byLink(second, 'p');
  copy.view = openPage();
  first.togglePin('p');
  sync.flush();
  assert.ok(second.tabs.includes(copy));
  assert.equal(copy.pinnedUrl, null);
});

test('a folder change of a pinned tab follows to the other window', () => {
  const { managers, sync } = windows(['a', '*b'], ['s']);
  const [first, second] = managers;
  sync.join();
  first.setTabGroup('b', 'Work');
  sync.flush();
  assert.equal(byLink(second, 'b').group, 'Work');
});

test('an unpin not yet sent from one window is not undone by the other', () => {
  const { managers, sync } = windows(['*a', '*c', 'x'], ['s']);
  const [first, second] = managers;
  sync.join();
  second.togglePin(byLink(second, 'c').id);
  first.togglePin('x');
  sync.flush();
  const pins = (manager) => manager.tabs.filter((tab) => tab.pinnedUrl).map((tab) => tab.link);
  assert.deepEqual(pins(first), ['a', 'x']);
  assert.deepEqual(pins(second), ['a', 'x']);
});

test('a change sent first by another window does not pin a tab again that was just unpinned here', () => {
  const { managers, sync } = windows(['*p', 'a'], ['s']);
  const [first, second] = managers;
  sync.join();
  second.changed(true);
  first.togglePin('p');
  sync.flush();
  assert.equal(byLink(first, 'p').pinnedUrl, null);
  assert.equal(byLink(second, 'p'), undefined);
});

test('a space opened in one window is not filled again with its saved tabs in another', () => {
  const { managers, sync } = windows(['a'], ['s']);
  const [first, second] = managers;
  for (const manager of managers) {
    manager.options.spaceIds = () => ['work'];
    manager.options.spaceSeed = () => ({ activeTabId: 'w', tabs: [{ id: 'w', url: 'https://w.example/' }] });
  }
  first.sessions.enterSpace('work');
  sync.join();
  second.sessions.enterSpace('work');
  assert.ok(first.tabs.some((tab) => tab.space === 'work'));
  assert.ok(!second.tabs.some((tab) => tab.space === 'work'));
});

test('a pinned page moved to a new window leaves its closed tile behind', () => {
  const { managers, sync } = windows(['a', '*p', '*q'], ['s']);
  const [first, second] = managers;
  first.tabs[1].url = 'https://p.example/deep';
  sync.join();
  const moved = first.detach('p');
  sync.flush();
  assert.equal(moved.link, 'p');
  assert.equal(moved.url, 'https://p.example/deep');
  assert.deepEqual(links(first), ['a', 'p', 'q']);
  const tile = byLink(first, 'p');
  assert.notEqual(tile, moved);
  assert.equal(tile.view, null);
  assert.equal(tile.url, 'https://p.example/');
  assert.ok(byLink(second, 'p'), 'no other window loses the pin');
});

test('an ordinary tab moved to a new window leaves nothing behind', () => {
  const { managers, sync } = windows(['a', 'b'], ['s']);
  const [first] = managers;
  sync.join();
  const moved = first.detach('b');
  assert.deepEqual(links(first), ['a']);
  assert.notEqual(moved.link, 'b');
});

test('a tab in use in one window is not archived from another', () => {
  const { managers } = windows(['a', 'b'], ['x']);
  const [first, second] = managers;
  // Profiles from when windows shared every tab still hold such copies.
  for (const link of ['a', 'b'])
    second.tabs.push(second.createRecord({ id: `${link}2`, link, url: `https://${link}.example/` }));
  const old = Date.now() - 48 * 3_600_000;
  for (const tab of second.tabs) tab.inactiveSince = old;
  byLink(first, 'b').inactiveSince = old;
  assert.equal(second.archiveInactive(Date.now(), 24), 1);
  assert.deepEqual(links(second), ['x', 'a']);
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
