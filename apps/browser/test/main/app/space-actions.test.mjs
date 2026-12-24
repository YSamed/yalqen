import assert from 'node:assert/strict';
import { test } from 'node:test';
import actions from '../../../dist/main/app/space-actions.js';
import i18n from '../../../dist/shared/i18n.js';

const { runSpaceAction } = actions;
const nameOf = (number) => i18n.t('spaces.newName', { number });

function store() {
  const changes = [];
  const spaces = [
    { id: 'a', name: nameOf(1) },
    { id: 'b', name: 'Work' },
  ];
  const known = (id) => spaces.some((space) => space.id === id);
  return {
    changes,
    spaces: () => spaces,
    create: (name) => (changes.push(['create', name]), 'new'),
    rename: (id, name) => known(id) && !!changes.push(['rename', id, name]),
    setProfile: (id, profile) => known(id) && !!changes.push(['share', id, profile]),
    remove: (id) => !!changes.push(['remove', id]),
  };
}

test('a new space takes the first free number', async () => {
  const workspaces = store();
  assert.equal(await runSpaceAction(workspaces, 'create'), 'new');
  assert.deepEqual(workspaces.changes, [['create', nameOf(2)]]);
});

test('a command answers with the space it changed, or null when it changed none', async () => {
  const workspaces = store();
  assert.equal(await runSpaceAction(workspaces, 'rename', 'b', 'Home'), 'b');
  assert.equal(await runSpaceAction(workspaces, 'rename', 'missing', 'Home'), null);
  assert.equal(await runSpaceAction(workspaces, 'share', 'b', null), 'b');
  assert.equal(await runSpaceAction(workspaces, 'share', 'b', 5), null);
  assert.equal(await runSpaceAction(workspaces, 'rename', 5, 'Home'), null);
  assert.equal(await runSpaceAction(workspaces, 'explode', 'b'), null);
  assert.deepEqual(workspaces.changes, [
    ['rename', 'b', 'Home'],
    ['share', 'b', null],
  ]);
});

test('a space is only removed after the user agrees', async () => {
  const workspaces = store();
  const asked = [];
  const answer = (agreed) => async (name) => (asked.push(name), agreed);
  assert.equal(await runSpaceAction(workspaces, 'remove', 'missing', undefined, answer(true)), null);
  assert.equal(await runSpaceAction(workspaces, 'remove', 'b', undefined, answer(false)), null);
  assert.deepEqual(workspaces.changes, []);
  assert.equal(await runSpaceAction(workspaces, 'remove', 'b', undefined, answer(true)), 'b');
  assert.deepEqual(asked, ['Work', 'Work']);
  assert.deepEqual(workspaces.changes, [['remove', 'b']]);
});
