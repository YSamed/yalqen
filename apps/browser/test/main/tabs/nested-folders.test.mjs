import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import workspaces from '../../../dist/main/library/workspaces.js';
import persistence from '../../../dist/main/tabs/persistence.js';
import shortcuts from '../../../dist/main/tabs/tab-shortcuts.js';
import tabs from '../../../dist/main/tabs/tabs.js';
import groups from '../../../dist/shared/tab-groups.js';

function manager() {
  const manager = new tabs.TabManager({
    window: { contentView: { removeChildView() {} } },
    freezeBackground: () => false,
    onChange() {},
    onPrivateEnded() {},
    closed: [],
  });
  for (const id of ['a', 'b', 'c', 'd'])
    manager.tabs.push(manager.createRecord({ id, url: `https://${id}.example/`, title: id }));
  manager.activeId = 'a';
  return manager;
}

function nested() {
  const m = manager();
  m.setTabGroup('a', 'Work');
  m.setTabGroup('b', 'Docs');
  m.setTabGroup('c', 'Drafts');
  assert.equal(m.moveGroup('Docs', 'Work'), true);
  assert.equal(m.moveGroup('Drafts', 'Docs'), true);
  return m;
}

const view = (m) => m.groupView().map(({ name, parent, count }) => [name, parent, count]);

test('a folder moves into another folder and the sidebar order follows the nesting', () => {
  const m = nested();
  assert.deepEqual(view(m), [
    ['Work', null, 1],
    ['Docs', 'Work', 1],
    ['Drafts', 'Docs', 1],
  ]);
  m.setTabGroup('d', 'Work');
  assert.deepEqual(
    shortcuts.tabListOrder(m.tabs, m.openedPinned, m.groupParents).map((tab) => tab.id),
    ['a', 'd', 'b', 'c'],
  );
});

test('a tab moves into a nested folder and expands every collapsed ancestor', () => {
  const m = nested();
  m.toggleGroup('Work');
  m.toggleGroup('Docs');
  assert.equal(m.setTabGroup('d', 'Drafts'), true);
  assert.equal(m.tabs.find((tab) => tab.id === 'd').group, 'Drafts');
  assert.equal(
    m.groupView().some((group) => group.collapsed),
    false,
  );
});

test('a folder cannot move into itself or into its own descendant', () => {
  const m = nested();
  assert.equal(m.moveGroup('Work', 'Work'), false);
  assert.equal(m.moveGroup('Work', 'Docs'), false);
  assert.equal(m.moveGroup('Work', 'Drafts'), false);
  assert.equal(m.moveGroup('Work', 'Missing'), false);
  assert.equal(m.moveGroup('Docs', ''), false);
  assert.deepEqual(m.groupTargets('Work'), []);
  assert.deepEqual(m.groupTargets('Drafts'), ['Work']);
  assert.equal(m.moveGroup('Drafts', null), true);
  assert.equal(m.groupView().find((group) => group.name === 'Drafts').parent, null);
});

test('renaming keeps the nesting and removing a folder lifts its tabs and subfolders one level', () => {
  const m = nested();
  assert.equal(m.renameGroup('Docs', 'Notes'), true);
  assert.deepEqual(view(m)[1], ['Notes', 'Work', 1]);
  assert.deepEqual(view(m)[2], ['Drafts', 'Notes', 1]);
  m.removeGroup('Notes');
  assert.equal(m.tabs.find((tab) => tab.id === 'b').group, 'Work');
  assert.deepEqual(view(m), [
    ['Work', null, 2],
    ['Drafts', 'Work', 1],
  ]);
  m.removeGroup('Work');
  assert.deepEqual(view(m), [['Drafts', null, 1]]);
});

test('a folder with only subfolders stays, and an empty subfolder disappears', () => {
  const m = nested();
  m.setTabGroup('a', null);
  assert.deepEqual(view(m)[0], ['Work', null, 0]);
  m.setTabGroup('b', null);
  m.setTabGroup('c', null);
  assert.deepEqual(view(m), []);
  assert.equal(m.groupParents.size, 0);
});

test('nested folders keep closed pins in sidebar order through session and Space transfer', () => {
  const m = manager();
  m.setTabGroup('b', 'Work');
  m.setTabGroup('c', 'Docs');
  m.setTabGroup('d', 'Docs');
  m.moveGroup('Docs', 'Work');
  m.setTabGroup('b', null);
  m.togglePin('b');
  m.togglePin('c');
  m.togglePin('d');
  m.openedPinned.clear();

  assert.deepEqual(
    m.listOrder().map(({ id }) => id),
    ['a', 'c', 'd'],
  );
  m.moveRow('d', 'c', false);
  assert.deepEqual(
    m.listOrder().map(({ id }) => id),
    ['a', 'd', 'c'],
  );
  m.toggleGroup('Work');

  const saved = m.toSavedWindow();
  const pins = persistence.pinnedOnly(saved);
  assert.deepEqual(
    pins.tabs.map(({ id, group }) => [id, group]),
    [
      ['b', undefined],
      ['d', 'Docs'],
      ['c', 'Docs'],
    ],
  );
  assert.deepEqual(pins.groupParents, { Docs: 'Work' });

  const file = workspaces.parseSpaceFile(
    workspaces.spaceFileText({ name: 'Work', icon: null, isolated: false, window: saved }),
  );
  assert.deepEqual(file.window.groupParents, { Docs: 'Work' });
  assert.deepEqual(file.window.collapsedGroups, ['Work']);
  const target = manager();
  target.importIntoSpace(file.window, target.space);
  assert.deepEqual(
    target.groupView().map(({ name, collapsed, count }) => [name, collapsed, count]),
    [
      ['Work', true, 0],
      ['Docs', false, 2],
    ],
  );
  const importedPins = target.here.filter(({ group }) => group === 'Docs');
  assert.deepEqual(
    importedPins.map(({ pinnedUrl }) => pinnedUrl),
    ['https://d.example/', 'https://c.example/'],
  );
  assert.equal(target.setTabGroup(importedPins[0].id, null), true);
  assert.equal(importedPins[0].pinnedUrl, 'https://d.example/');
  assert.ok(!target.listOrder().includes(importedPins[0]));
});

test('nesting survives a session save and load, and old sessions without it still load', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-folders-'));
  try {
    const m = nested();
    m.toggleGroup('Docs');
    const store = new persistence.SessionStore(dir);
    store.saveNow({ version: 2, windows: [m.toSavedWindow()] });
    const [saved] = new persistence.SessionStore(dir).load().windows;
    assert.deepEqual(saved.groupParents, { Docs: 'Work', Drafts: 'Docs' });
    assert.deepEqual(saved.collapsedGroups, ['Docs']);
    assert.deepEqual([...groups.parseGroupParents(saved.groupParents)], [...m.groupParents]);
    assert.deepEqual([...groups.parseGroupParents(persistence.pinnedOnly(saved).groupParents)], [...m.groupParents]);
    assert.equal('groupParents' in manager().toSavedWindow(), false);
    assert.equal(groups.parseGroupParents(undefined).size, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('saved nesting with cycles, self references or invalid names is dropped', () => {
  const parsed = groups.parseGroupParents({ A: 'B', B: 'A', C: 'C', D: 7, '': 'A', E: 'A' });
  assert.deepEqual(
    [...parsed],
    [
      ['A', 'B'],
      ['E', 'A'],
    ],
  );
});

const names = (m) => m.groupView().map(({ name, parent }) => (parent ? `${parent}/${name}` : name));

test('a folder reorders among its siblings and keeps ungrouped tabs in place', () => {
  const m = manager();
  m.setTabGroup('a', 'B');
  m.setTabGroup('b', 'C');
  m.setTabGroup('d', 'A');
  assert.deepEqual(names(m), ['B', 'C', 'A']);
  assert.equal(m.reorderGroup('A', 'C', false), true);
  assert.deepEqual(names(m), ['B', 'A', 'C']);
  assert.equal(m.reorderGroup('B', 'C', true), true);
  assert.deepEqual(names(m), ['A', 'C', 'B']);
  assert.equal(m.tabs[2].id, 'c');
  assert.deepEqual(
    m.toSavedWindow().tabs.map((tab) => tab.group ?? null),
    ['A', 'C', null, 'B'],
  );
});

test('reordering children keeps their parent in its place among its own siblings', () => {
  const m = manager();
  m.setTabGroup('a', 'A');
  m.setTabGroup('b', 'Q');
  m.setTabGroup('c', 'B');
  m.setTabGroup('d', 'P');
  assert.equal(m.moveGroup('A', 'P'), true);
  assert.equal(m.moveGroup('B', 'P'), true);
  assert.deepEqual(names(m), ['P', 'P/A', 'P/B', 'Q']);
  assert.equal(m.reorderGroup('A', 'B', true), true);
  assert.deepEqual(names(m), ['P', 'P/B', 'P/A', 'Q']);
});

test('a folder dropped beside a folder of another level takes that level', () => {
  const m = nested();
  m.setTabGroup('d', 'Later');
  assert.equal(m.reorderGroup('Later', 'Docs', false), true);
  assert.deepEqual(names(m), ['Work', 'Work/Later', 'Work/Docs', 'Docs/Drafts']);
  assert.equal(m.reorderGroup('Drafts', 'Work', true), true);
  assert.equal(m.groupView().find((group) => group.name === 'Drafts').parent, null);
});

test('a folder cannot reorder beside itself, its own descendant or a missing folder', () => {
  const m = nested();
  assert.equal(m.reorderGroup('Work', 'Work', false), false);
  assert.equal(m.reorderGroup('Work', 'Drafts', false), false);
  assert.equal(m.reorderGroup('Work', 'Missing', false), false);
  assert.equal(m.reorderGroup('', 'Work', false), false);
  assert.deepEqual(names(m), ['Work', 'Work/Docs', 'Docs/Drafts']);
});

test('a tab filed into a folder joins its end, so a reordered folder keeps its place', () => {
  const m = manager();
  m.setTabGroup('b', 'B');
  m.setTabGroup('c', 'A');
  assert.equal(m.reorderGroup('A', 'B', false), true);
  assert.equal(m.setTabGroup('a', 'B'), true);
  assert.deepEqual(names(m), ['A', 'B']);
  assert.deepEqual(
    m.tabs.map((tab) => tab.id),
    ['c', 'b', 'a', 'd'],
  );
});

test('Cmd+number counts only the tabs the sidebar shows, skipping collapsed folders', () => {
  const m = manager();
  m.setTabGroup('c', 'Work');
  m.setTabGroup('d', 'Work');
  let picked = null;
  m.activate = (id) => (picked = id);
  const pick = (index) => (m.selectByIndex(index), picked);
  assert.deepEqual([pick(2), pick(3)], ['c', 'd']);
  m.toggleGroup('Work');
  picked = null;
  assert.equal(pick(2), null);
  assert.equal(pick(-1), 'b');
  m.setTabGroup('b', 'Docs');
  assert.equal(m.moveGroup('Docs', 'Work'), true);
  m.toggleGroup('Docs');
  assert.equal(pick(-1), 'd');
  assert.equal(pick(1), 'c');
});

test('Cmd+number skips an open pinned tab, which has only its tile, but not one in a folder', () => {
  const m = manager();
  const pin = m.find('a');
  pin.pinnedUrl = pin.url;
  m.openedPinned.set('a', null);
  let picked = null;
  m.activate = (id) => (picked = id);
  const pick = (index) => (m.selectByIndex(index), picked);
  assert.deepEqual([pick(0), pick(1)], ['b', 'c']);
  pin.group = 'Work';
  assert.equal(pick(-1), 'a');
});
