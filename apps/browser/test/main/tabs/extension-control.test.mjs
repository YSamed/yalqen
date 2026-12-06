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
