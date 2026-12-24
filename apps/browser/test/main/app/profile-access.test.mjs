import assert from 'node:assert/strict';
import { test } from 'node:test';
import access from '../../../dist/main/app/profile-access.js';

const OWN = '11111111-2222-4333-8444-555555555555';
const partition = `persist:space-${OWN}`;
const daily = { name: 'daily' };
const own = { name: 'own' };
const privateSession = { name: 'private' };

function setup(space = null) {
  const shared = { name: 'shared', permissions: 'shared permissions' };
  const data = { name: 'own data', permissions: 'own permissions' };
  return access.createProfileAccess({
    sessions: { daily, spaces: new Map([[partition, own]]) },
    workspaces: {
      spaces: () => [{ id: 'work' }],
      profile: (id) => (id === 'work' ? OWN : null),
      storedPartitions: () => [partition, 'persist:space-broken'],
    },
    profileStores: { shared, get: (profile) => (profile === null ? shared : profile === OWN ? data : null) },
    privatePermissions: () => 'private permissions',
    spaceOf: () => space,
  });
}

test('a page reads the data of the profile its session belongs to, and a private page reads none', () => {
  const { dataFor, permissionsFor } = setup();
  assert.equal(dataFor({ session: daily }).name, 'shared');
  assert.equal(dataFor({ session: own }).name, 'own data');
  assert.equal(dataFor({ session: privateSession }), null);
  assert.equal(permissionsFor(own, false), 'own permissions');
  assert.equal(permissionsFor(privateSession, true), 'private permissions');
  assert.equal(permissionsFor(privateSession, false), null);
  assert.equal(permissionsFor(null, false), null);
});

test('a settings page opened for a space reads that space, and an unknown space gets no data', () => {
  assert.equal(setup('work').dataFor({ session: daily }).name, 'own data');
  assert.equal(setup('').dataFor({ session: daily }).name, 'shared');
  assert.equal(setup('deleted').dataFor({ session: daily }), null);
});

test('the library falls back to the shared pool, and every stored profile is known', () => {
  const { libraryFor, libraryForSpace, knownLibraries } = setup();
  assert.equal(libraryFor(privateSession).name, 'shared');
  assert.equal(libraryFor(null).name, 'shared');
  assert.equal(libraryFor(own).name, 'own data');
  assert.equal(libraryForSpace('work').name, 'own data');
  assert.equal(libraryForSpace('').name, 'shared');
  assert.deepEqual(
    knownLibraries().map(({ name }) => name),
    ['shared', 'own data'],
  );
});
