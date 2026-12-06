import assert from 'node:assert/strict';
import { test } from 'node:test';
import tabs from '../../../dist/main/tabs/tabs.js';

function fixture() {
  const manager = new tabs.TabManager({
    window: { contentView: { removeChildView() {} } },
    freezeBackground: () => false,
    onHtmlFullScreenChange() {},
    onChange() {},
    onPrivateEnded() {},
    closed: [],
  });
  const contents = new Map();
  for (const id of ['a', 'b', 'c']) {
    const record = manager.createRecord({ id, url: `https://${id}.example/` });
    const webContents = {
      id,
      muted: false,
      isDestroyed: () => false,
      setAudioMuted: (muted) => (webContents.muted = muted),
    };
    record.view = { webContents };
    contents.set(id, webContents);
    manager.tabs.push(record);
  }
  manager.activeId = 'a';
  manager.activate = (id) => {
    manager.activeId = id;
  };
  return { manager, contents };
}

test('extensions see the strip index and can activate, move, pin and mute a tab', () => {
  const { manager, contents } = fixture();
  assert.equal(manager.extensionControl({ id: 'other' }), null);
  const control = manager.extensionControl(contents.get('b'));
  assert.equal(control.index, 1);
  assert.equal(control.pinned, false);

  control.activate();
  assert.equal(manager.activeId, 'b');

  control.move(2);
  assert.deepEqual(
    manager.tabs.map(({ id }) => id),
    ['a', 'c', 'b'],
  );
  assert.equal(manager.extensionControl(contents.get('b')).index, 2);

  control.setMuted(true);
  control.setMuted(true);
  assert.equal(manager.extensionControl(contents.get('b')).muted, true);
  assert.equal(contents.get('b').muted, true);

  control.setPinned(true);
  control.setPinned(true);
  assert.equal(manager.extensionControl(contents.get('b')).pinned, true);
  control.setPinned(false);
  assert.equal(manager.extensionControl(contents.get('b')).pinned, false);
});

test('extensions group one tab at a time and rename or collapse a group', () => {
  const { manager, contents } = fixture();
  manager.selected = new Set(['a', 'b']);
  const control = manager.extensionControl(contents.get('a'));
  assert.equal(control.setGroup('Work'), true);
  assert.deepEqual(
    manager.tabs.map(({ id, group }) => [id, group]),
    [
      ['a', 'Work'],
      ['b', null],
      ['c', null],
    ],
    'the user selection was grouped too',
  );
  assert.equal(manager.extensionControl(contents.get('a')).group, 'Work');
  assert.equal(control.setGroup(''), false);

  const groups = manager.extensionGroups();
  assert.equal(groups.newName('Work'), 'Work 2');
  assert.equal(groups.rename('Work', 'Research'), true);
  groups.setCollapsed('Research', true);
  groups.setCollapsed('Research', true);
  assert.deepEqual(groups.list(), [{ name: 'Research', count: 1, collapsed: true, parent: null }]);
  assert.equal(control.setGroup(null), true);
  assert.deepEqual(groups.list(), []);
});

test('a new tab opens the extension new tab page outside private windows', () => {
  const opened = (options, openOptions) => {
    const manager = new tabs.TabManager({
      window: { contentView: { removeChildView() {} } },
      freezeBackground: () => false,
      onHtmlFullScreenChange() {},
      onChange() {},
      onPrivateEnded() {},
      closed: [],
      upgradeHttp: () => null,
      newTabOverride: () => 'chrome-extension://abc/newtab.html',
      ...options,
    });
    manager.activate = () => {};
    const id = manager.open(undefined, { activate: true, ...openOptions });
    return manager.tabs.find((tab) => tab.id === id).url;
  };
  assert.equal(opened({}), 'chrome-extension://abc/newtab.html');
  assert.equal(opened({}, { isPrivate: true }), 'yalqen://newtab/');
  assert.equal(opened({ newTabOverride: () => null }), 'yalqen://newtab/');
});
