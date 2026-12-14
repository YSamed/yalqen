import assert from 'node:assert/strict';
import { test } from 'node:test';
import coUse from '../../../dist/main/tabs/co-use.js';
import tab from '../../../dist/main/tabs/tab.js';
import tabs from '../../../dist/main/tabs/tabs.js';

function manager(specs) {
  let saves = 0;
  const m = new tabs.TabManager({
    window: { contentView: { removeChildView() {} } },
    freezeBackground: () => false,
    onChange: (persist) => persist && saves++,
    onPrivateEnded() {},
    closed: [],
  });
  for (const spec of specs) m.tabs.push(m.createRecord(spec));
  m.activeId = specs[0]?.id ?? null;
  return { m, saves: () => saves };
}

const trip = [
  { id: 'search', url: 'https://www.google.com/search?q=roma+otel', title: 'roma otel - Google Search' },
  {
    id: 'hotel',
    url: 'https://hotel.example/',
    title: 'Hotel Artemide',
    openedBy: { id: 'search', kind: 'child' },
  },
  { id: 'rooms', url: 'https://rooms.example/', title: 'Centro Rooms', openedBy: { id: 'search', kind: 'child' } },
  { id: 'news', url: 'https://news.example/', title: 'Haberler' },
];

test('suggestions skip pinned, private and grouped tabs and get unique names', () => {
  const { m } = manager([
    ...trip,
    { id: 'pinned', url: 'https://hotel.example/p', title: 'Hotel', pinnedUrl: 'https://hotel.example/p' },
    { id: 'kept', url: 'https://rooms.example/k', title: 'Rooms', group: 'Roma otel' },
  ]);
  const [group, ...rest] = m.organizeSuggestions('Folder');
  assert.deepEqual(rest, []);
  assert.deepEqual(group.tabIds, ['search', 'hotel', 'rooms']);
  assert.equal(group.name, 'Roma otel 2');
  assert.equal(group.reason, 'opener');
});

test('applying files the tabs and undo returns only tabs still in those folders', () => {
  const { m, saves } = manager(trip);
  const groups = m.organizeSuggestions('Folder');
  assert.equal(m.canUndoOrganize, false);
  const motions = [];
  assert.equal(
    m.applyOrganize(groups, (motion) => motions.push([motion, saves()])),
    1,
  );
  assert.equal(saves(), 1);
  assert.deepEqual(motions, [
    [{ undo: false, groups: [{ name: 'Roma otel', reason: 'opener', tabIds: ['search', 'hotel', 'rooms'] }] }, 0],
  ]);
  assert.deepEqual(
    m.tabs.map((item) => item.group),
    ['Roma otel', 'Roma otel', 'Roma otel', null],
  );
  assert.equal(m.canUndoOrganize, true);
  m.setTabGroup('rooms', 'Elsewhere');
  assert.equal(
    m.undoOrganize((motion) => motions.push(motion)),
    true,
  );
  assert.deepEqual(motions.at(-1), { undo: true, groups: [{ name: '', reason: null, tabIds: ['search', 'hotel'] }] });
  assert.deepEqual(
    m.tabs.map((item) => item.group),
    [null, null, 'Elsewhere', null],
  );
  assert.equal(m.canUndoOrganize, false);
  assert.equal(m.undoOrganize(), false);
});

test('a stale plan does not move tabs the user filed or closed meanwhile', () => {
  const { m } = manager(trip);
  const groups = m.organizeSuggestions('Folder');
  m.setTabGroup('hotel', 'Mine');
  m.tabs.splice(
    m.tabs.findIndex((item) => item.id === 'rooms'),
    1,
  );
  assert.equal(m.applyOrganize(groups), 1);
  assert.deepEqual(
    m.tabs.map((item) => [item.id, item.group]),
    [
      ['search', 'Roma otel'],
      ['hotel', 'Mine'],
      ['news', null],
    ],
  );
});

test('the opener record survives a save and restore but not a dangling id or a copy', () => {
  const restored = tab.createTab({ ...tab.savedTab(tab.createTab(trip[1])), url: trip[1].url });
  assert.deepEqual(restored.openedBy, { id: 'search', kind: 'child' });
  assert.equal(tab.createTab({ ...trip[1], id: undefined }).openedBy, null);
  assert.equal(tab.createTab({ ...trip[1], openedBy: { id: 'search', kind: 'bogus' } }).openedBy, null);

  const { m } = manager([]);
  m.activate = () => {};
  m.restore({ activeTabId: 'hotel', tabs: [trip[1]] });
  assert.equal(m.tabs.find((item) => item.id === 'hotel').openedBy, null);
});

test('switching between tabs within two minutes counts as using them together', () => {
  const use = new coUse.CoUse();
  use.switched('a', 'b', 1000);
  use.switched('b', 'a', 1000);
  use.switched('a', 'c', coUse.CO_USE_WINDOW_MS + 1);
  assert.equal(use.weight('a', 'b'), 2 / 3);
  assert.equal(use.weight('b', 'a'), 2 / 3);
  assert.equal(use.weight('a', 'c'), 0);
  use.forget('b');
  assert.equal(use.weight('a', 'b'), 0);
});

test('each tab keeps at most ten partners and drops the weakest', () => {
  const use = new coUse.CoUse();
  for (let i = 0; i < 12; i++) for (let k = 0; k <= i; k++) use.switched('hub', `t${i}`, 0);
  assert.equal(use.weight('hub', 't0'), 0);
  assert.equal(use.weight('hub', 't11'), 1);
});

test('applying stops at the folder limit even if folders were added after the suggestion', () => {
  const filler = Array.from({ length: 49 }, (_, i) => ({
    id: `f${i}`,
    url: `https://f${i}.example/`,
    title: 'f',
    group: `G${i}`,
  }));
  const { m } = manager([...trip, ...filler]);
  assert.equal(
    m.applyOrganize([
      { name: 'One', tabIds: ['search'] },
      { name: 'Two', tabIds: ['news'] },
    ]),
    1,
  );
  assert.equal(m.groupView().length, 50);
  assert.equal(m.tabs.find((item) => item.id === 'news').group, null);
});

test('the sidebar count is the same set of tabs organizing would use', () => {
  const { m } = manager([
    ...trip,
    { id: 'pinned', url: 'https://hotel.example/p', title: 'Hotel', pinnedUrl: 'https://hotel.example/p' },
    { id: 'kept', url: 'https://rooms.example/k', title: 'Rooms', group: 'Roma otel' },
    { id: 'local', url: 'file:///notes.txt', title: 'Notes' },
  ]);
  m.favoriteTabs.set('https://news.example/', 'news');
  m.snapshot = () => ({});
  assert.equal(m.state().organizableTabs, 3);
});
