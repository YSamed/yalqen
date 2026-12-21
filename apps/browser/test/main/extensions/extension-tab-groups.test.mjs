import assert from 'node:assert/strict';
import { test } from 'node:test';
import groups from '../../../dist/main/extensions/extension-tab-groups.js';

function fixture() {
  const events = [];
  const group = { name: 'Work', collapsed: false };
  const control = {
    list: () => [group],
    rename(_from, to) {
      if (to === 'Rejected') return false;
      group.name = to;
      api.changed(1);
      return true;
    },
  };
  const api = new groups.ExtensionTabGroups(
    {
      groupControl: () => control,
      windows: () => [{ id: 1 }],
    },
    {
      currentWindow: () => 1,
      checkPermission(id) {
        if (id !== 'allowed') throw new Error('Missing tabGroups permission');
      },
      emit: (event, args) => events.push([event, ...args]),
    },
  );
  api.changed(1);
  return { api, events, group };
}

test('a synchronous rename keeps the group id and emits one update, including after a rejected rename', () => {
  const { api, events } = fixture();
  const id = api.groupId(1, 'Work');
  assert.throws(() => api.call('allowed', 'groupUpdate', [id, { title: 'Rejected' }]), /Cannot rename/);
  assert.equal(api.call('allowed', 'groupGet', [id]).title, 'Work');
  const updated = api.call('allowed', 'groupUpdate', [id, { title: 'Docs', color: 'blue' }]);
  assert.equal(updated.id, id);
  assert.deepEqual(events, [['tabGroups.onUpdated', updated]]);
  assert.deepEqual(api.call('allowed', 'groupQuery', [{ windowId: -2, title: 'Doc*' }]), [updated]);
  api.windowRemoved(1);
  assert.throws(() => api.call('allowed', 'groupGet', [id]), /No group/);
  assert.notEqual(api.groupId(1, 'Docs'), id);
});

test('an unauthorized group update fails before the title or events change', () => {
  const { api, events, group } = fixture();
  const id = api.groupId(1, 'Work');
  assert.throws(() => api.call('blocked', 'groupUpdate', [id, { title: 'Docs' }]), /permission/);
  assert.equal(group.name, 'Work');
  assert.deepEqual(events, []);
});
